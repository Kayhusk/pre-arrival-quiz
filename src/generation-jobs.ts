import { waitUntil } from "@vercel/functions";
import { AppError, config } from "./config.ts";
import type { QuizGeneration } from "./generation.ts";
import { GenerationStore } from "./generation-store.ts";
import { idempotent, joinedDatabase, type RequestIdentity } from "./idempotency.ts";
import { bounded } from "./deadline.ts";
import { failure, logLine } from "./run-log.ts";

/** Reserve once and return immediately. The engine has one path, with the same stored run ID. */
export async function startGeneration(
  g: QuizGeneration,
  buildingId: string,
  identity: RequestIdentity,
  keepRunning?: (work: Promise<unknown>) => void,
  requestBody: unknown = { buildingId },
) {
  let created = false;
  const receipt = await idempotent(g.jobs.db, identity, { buildingId, requestBody }, async (tx) => {
    await tx.exec("SAVEPOINT quiz_reservation");
    try {
      if (!g.ready()) throw new AppError(503, "recorded_mode", g.unavailableReason());
      const id = await new GenerationStore(joinedDatabase(tx), g.jobs.now, g.jobs.online).reserve(buildingId);
      await tx.exec("RELEASE SAVEPOINT quiz_reservation");
      created = true;
      return { id };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await tx.exec("ROLLBACK TO SAVEPOINT quiz_reservation");
      await tx.exec("RELEASE SAVEPOINT quiz_reservation");
      return { error: { status: error.status, code: error.code, message: error.message } };
    }
  });
  if (receipt.error) throw new AppError(receipt.error.status, receipt.error.code, receipt.error.message);
  const id = receipt.id!;
  if (created) {
    const work = Promise.resolve()
      .then(() => g.make(buildingId, id))
      .catch(async (error) => {
        logLine({ run: id, step: "background", ok: false, ...failure(error) });
        const run = await g.jobs.get(id);
        if (run?.status === "running")
          await g.jobs.finish(id, {
            error: "generation_failed",
            message: "The run stopped. Your current questions are unchanged.",
          });
      });
    if (keepRunning) keepRunning(work);
    else if (g.jobs.online) waitUntil(work);
    else void work;
  }
  return (await g.jobs.get(id))!;
}

export async function promoteGeneration(
  g: QuizGeneration,
  buildingId: string,
  runId: string,
  identity: RequestIdentity,
) {
  const run = await g.jobs.get(runId);
  if (!run || run.buildingId !== buildingId)
    throw new AppError(404, "draft_unavailable", "Those questions are not waiting for this building.");
  // No network call is held inside the short activation transaction.
  const fresh = await bounded((signal) => g.source.refresh(buildingId, signal), config.generation.sourceTimeoutMs);
  try {
    if (fresh.cached)
      throw new AppError(
        502,
        "rules_unreachable",
        "The rules page cannot be read right now. These questions are still waiting.",
      );
    if (fresh.hash !== run.rulesHash)
      throw new AppError(409, "rules_changed", "The rules changed. These questions were not used.");
    return await idempotent(g.jobs.db, identity, { buildingId, runId }, async (tx) =>
      new GenerationStore(joinedDatabase(tx), g.jobs.now, g.jobs.online).useDraft(runId),
    );
  } catch (error) {
    if (
      error instanceof AppError &&
      ["rules_changed", "stale_quiz", "draft_unavailable", "question_pulled", "rules_moved_on"].includes(error.code)
    )
      await g.jobs.discardDraft(runId, error.code);
    throw error;
  }
}

export function attachGenerationJobs(g: QuizGeneration) {
  return Object.assign(g, {
    start: (buildingId: string, identity: RequestIdentity) => startGeneration(g, buildingId, identity),
    promote: (buildingId: string, runId: string, identity: RequestIdentity) =>
      promoteGeneration(g, buildingId, runId, identity),
  });
}

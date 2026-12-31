import { AppError, getBuilding, quizSettings, type Topic } from "./config.ts";
import type { Queries } from "./database.ts";
import type { Quiz } from "./model.ts";
import { validateQuiz } from "./quizzes.ts";
import { assertNotPulled } from "./withdraw.ts";

function tripForm(value: unknown) {
  if (!Array.isArray(value)) return null;
  return JSON.stringify(
    (value as Partial<Topic>[]).map(({ id, stay }) => [
      id,
      stay?.ask ?? null,
      stay?.says ?? null,
      !!stay?.onlyAdds,
      stay?.more?.one ?? null,
      stay?.more?.more ?? null,
      stay?.more?.says ?? null,
    ]),
  );
}

/** Returning to the same page can reuse checked questions, but never a withdrawn question or an older trip form. */
export async function reuseQuiz(tx: Queries, buildingId: string, hash: string) {
  const current = (
    await tx.query<{ rules_hash: string }>(
      "SELECT q.rules_hash FROM current_quizzes c JOIN quiz_versions q ON q.id=c.quiz_id WHERE c.building_id=$1 FOR UPDATE OF c",
      [buildingId],
    )
  ).rows[0];
  if (current?.rules_hash === hash) return;
  const candidates = (
    await tx.query<{ definition: Quiz }>(
      `SELECT definition FROM quiz_versions WHERE building_id=$1 AND rules_hash=$2
    AND definition->'settingsSnapshot'->'mustAsk'=$3::jsonb
    ORDER BY definition->>'recordedAt' DESC,id DESC`,
      [buildingId, hash, JSON.stringify(getBuilding(buildingId).mustAsk)],
    )
  ).rows;
  for (const { definition: quiz } of candidates) {
    if (tripForm(quiz.settingsSnapshot?.topics) !== tripForm(quizSettings().topics)) continue;
    validateQuiz(quiz);
    try {
      await assertNotPulled(tx, quiz);
    } catch (error) {
      if (error instanceof AppError && error.code === "question_pulled") continue;
      throw error;
    }
    await tx.query(
      "INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2) ON CONFLICT(building_id) DO UPDATE SET quiz_id=$2",
      [buildingId, quiz.id],
    );
    return;
  }
}

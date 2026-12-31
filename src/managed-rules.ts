import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding } from "./config.ts";
import type { Queries } from "./database.ts";
import { idempotent, joinedDatabase, type RequestIdentity } from "./idempotency.ts";
import type { RulesState } from "./rule-source.ts";
import { sourceHash } from "./rules.ts";
import { editRulesText, validRulesText } from "./rules-editing.ts";
import type { RulesEditState } from "./rules-edit-view.ts";
import type { Store } from "./store.ts";
import { withUpdates } from "./store-updates.ts";
import { reuseQuiz } from "./reuse-quiz.ts";

type Version = {
  version: string;
  text: string;
  hash: string;
  at: string;
  previous: string | null;
  original: boolean;
  sequence: string;
};
const columns = `version,body AS text,hash,saved_at::text AS at,previous_version AS previous,original,sequence::text`;

/** A database failure is an error, never permission to read a different source. */
export async function managedRules(db: Queries, buildingId: string): Promise<RulesState | null> {
  getBuilding(buildingId);
  const row = (
    await db.query<Version>(
      `SELECT ${columns} FROM rule_edits WHERE version=(SELECT current_version FROM rule_documents WHERE building_id=$1)`,
      [buildingId],
    )
  ).rows[0];
  return row
    ? { text: row.text, hash: row.hash, version: row.version, recordedAt: row.at, cached: false, confirmed: true }
    : null;
}

export async function editorState(store: Store, buildingId: string, before?: string | null): Promise<RulesEditState> {
  const page = await store.rules(buildingId);
  if (page.cached || page.confirmed === false)
    throw new AppError(503, "rules_unreachable", "The rules cannot be read, so nothing can be changed.");
  let cursor: string | null = null;
  if (before) {
    cursor =
      (
        await store.db.query<{ sequence: string }>(
          "SELECT sequence::text FROM rule_edits WHERE building_id=$1 AND version=$2",
          [buildingId, before],
        )
      ).rows[0]?.sequence ?? null;
    if (!cursor) throw new AppError(404, "version_missing", "That saved version is not available.");
  }
  const history = (
    await store.db.query<Version>(
      `SELECT ${columns} FROM rule_edits WHERE building_id=$1 AND NOT original AND ($2::bigint IS NULL OR sequence<$2::bigint) ORDER BY rule_edits.sequence DESC LIMIT $3`,
      [buildingId, cursor, config.rulesEditor.historyPageSize + 1],
    )
  ).rows;
  const shownHistory = history.slice(0, config.rulesEditor.historyPageSize);
  if (!before) {
    const original = (
      await store.db.query<Version>(
        `SELECT ${columns} FROM rule_edits WHERE building_id=$1 AND original ORDER BY rule_edits.sequence ASC LIMIT 1`,
        [buildingId],
      )
    ).rows[0];
    if (original) shownHistory.push(original);
  }
  const current = page.version
    ? (await store.db.query<Version>(`SELECT ${columns} FROM rule_edits WHERE version=$1`, [page.version])).rows[0]
    : undefined;
  const previous = current?.previous
    ? (await store.db.query<{ body: string }>("SELECT body FROM rule_edits WHERE version=$1", [current.previous]))
        .rows[0]?.body
    : null;
  const quiz = await store.currentQuiz(buildingId).catch((error) => {
    if (error instanceof AppError && error.code === "quiz_unavailable") return null;
    throw error;
  });
  const run = await store.generation?.jobs.latest(buildingId);
  return {
    text: page.text,
    version: page.version ?? "file:" + page.hash,
    savedAt: current?.at ?? null,
    canUndo: !!current?.previous,
    before: previous ?? null,
    quizMatches: quiz?.rulesHash === page.hash,
    aiReady: store.generation?.ready() ?? false,
    running: !!run && ["running", "queued"].includes(run.status),
    history: shownHistory,
    historyOpen: !!before,
    historyBefore:
      history.length > config.rulesEditor.historyPageSize
        ? history[config.rulesEditor.historyPageSize - 1].version
        : null,
  };
}

export type RulesInput = {
  buildingId: string;
  version: string;
  action: string;
  line?: string;
  text?: string;
  restoreVersion?: string;
};
export async function saveRules(store: Store, input: RulesInput, identity: RequestIdentity) {
  const id = getBuilding(input.buildingId).id;
  // Reading the unedited source may involve IO. Keep it outside the short write transaction.
  const read = await store.rules(id);
  if (read.cached || read.confirmed === false)
    throw new AppError(503, "rules_unreachable", "The rules cannot be read, so nothing was saved.");
  return idempotent(store.db, identity, input, async (tx) => {
    await tx.query("INSERT INTO rule_documents(building_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    await tx.query("SELECT building_id FROM rule_documents WHERE building_id=$1 FOR UPDATE", [id]);
    const managed = await managedRules(tx, id),
      page = managed ?? read;
    const version = page.version ?? "file:" + page.hash;
    if (input.version !== version)
      throw new AppError(409, "stale_rules", "The rules changed in another tab. Nothing was saved.");
    let body: string;
    if (["change", "add", "remove"].includes(input.action)) {
      if (!/^\d+$/.test(input.line ?? "")) throw new AppError(400, "rule_format", "Choose a rule on this page.");
      body = editRulesText(
        page.text,
        input.action as "change" | "add" | "remove",
        Number(input.line),
        input.text ?? "",
      );
    } else if (input.action === "undo" || input.action === "restore") {
      const wanted =
        input.action === "undo"
          ? (
              await tx.query<{ previous: string | null }>(
                "SELECT previous_version AS previous FROM rule_edits WHERE building_id=$1 AND version=$2",
                [id, version],
              )
            ).rows[0]?.previous
          : input.restoreVersion;
      const old = wanted
        ? (
            await tx.query<{ body: string }>("SELECT body FROM rule_edits WHERE building_id=$1 AND version=$2", [
              id,
              wanted,
            ])
          ).rows[0]
        : undefined;
      if (!old)
        throw new AppError(
          400,
          input.action === "undo" ? "nothing_to_undo" : "version_missing",
          "That saved version is not available.",
        );
      body = old.body;
    } else throw new AppError(400, "rule_format", "Choose a rule action on this page.");
    validRulesText(body);
    if (body === page.text) return { version };
    const at = store.now().toISOString(),
      original = managed ? version : randomUUID();
    if (!managed)
      await tx.query(
        "INSERT INTO rule_edits(building_id,version,body,hash,saved_at,original) VALUES ($1,$2,$3,$4,$5,true)",
        [id, original, page.text, page.hash, at],
      );
    const next = randomUUID();
    await tx.query(
      "INSERT INTO rule_edits(building_id,version,body,hash,saved_at,previous_version) VALUES ($1,$2,$3,$4,$5,$6)",
      [id, next, body, sourceHash(body), at, original],
    );
    await tx.query("UPDATE rule_documents SET current_version=$2 WHERE building_id=$1", [id, next]);
    // Observe every save now, including a quick change and Undo before the next desk visit.
    const inside = Object.create(store) as Store;
    inside.db = joinedDatabase(tx);
    const quiz = await inside.currentQuiz(id).catch((error) => {
      if (error instanceof AppError && error.code === "quiz_unavailable") return null;
      throw error;
    });
    const quizzes = new Map(quiz ? [[quiz.id, quiz]] : []);
    await withUpdates(inside, id, [], page, quizzes, () => []);
    await withUpdates(
      inside,
      id,
      [],
      { text: body, hash: sourceHash(body), cached: false, recordedAt: at, confirmed: true },
      quizzes,
      () => [],
    );
    await reuseQuiz(tx, id, sourceHash(body));
    return { version: next };
  });
}

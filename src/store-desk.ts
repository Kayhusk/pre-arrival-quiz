import { AppError, getBuilding } from "./config.ts";
import { deskRows } from "./desk-rows.ts";
import { dayInZone } from "./dates.ts";
import type { DeskRow, Quiz } from "./model.ts";
import type { Store } from "./store.ts";
import { deskQuery, type DeskRecord } from "./store-queries.ts";

export async function desk(this: Store, buildingId: string, today?: string): Promise<DeskRow[]> {
  const building = getBuilding(buildingId);
  // A house without a checked quiz still has guests.
  const currentQuiz = await this.currentQuiz(buildingId).catch((error) => {
    if (error instanceof AppError && error.code === "quiz_unavailable") return null;
    throw error;
  });
  const currentRules = await this.rules(buildingId);
  const rows = (await this.db.query<DeskRecord>(deskQuery, [buildingId])).rows;
  // Many guests, few quizzes: each version is fetched once.
  const quizzes = new Map(currentQuiz ? [[currentQuiz.id, currentQuiz]] : []);
  const others = [
    ...new Set(rows.flatMap((r) => (r.attempt && !quizzes.has(r.attempt.quizId) ? [r.attempt.quizId] : []))),
  ];
  if (others.length)
    for (const { definition } of (
      await this.db.query<{ definition: Quiz }>("SELECT definition FROM quiz_versions WHERE id=ANY($1::text[])", [
        others,
      ])
    ).rows)
      quizzes.set(definition.id, definition);
  const now = this.now();
  return deskRows(rows, {
    building,
    currentQuiz,
    quizzes,
    currentRules,
    now,
    today: today ?? dayInZone(building.timeZone, now),
  });
}

const closing = ["arranged", "not_about"];
export async function mark(
  this: Store,
  arrivalId: string,
  attemptId: string | null,
  action: string,
  initials: string,
  expectedRevision: number,
) {
  if (!["sent", "undo", ...closing].includes(action))
    throw new AppError(400, "invalid_action", "Choose sent, arranged, not_about or undo.");
  if (typeof initials !== "string" || !/^[\p{L}0-9 .-]{0,20}$/u.test(initials.trim()))
    throw new AppError(400, "invalid_initials", "Initials are optional, up to 20 characters.");
  if (attemptId !== null && typeof attemptId !== "string")
    throw new AppError(400, "missing_attempt", "Include attemptId, or null for a guest who has not sent answers.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    throw new AppError(400, "missing_action_revision", "Include the desk revision shown on this row.");
  await this.db.transaction(async (tx) => {
    if (!(await tx.query("SELECT id FROM arrivals WHERE id=$1 FOR UPDATE", [arrivalId])).rows.length)
      throw new AppError(404, "arrival_not_found", "That arrival is not available.");
    const latest = (
      await tx.query<{ id: string; submitted_at: string | null }>(
        "SELECT id,submitted_at FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1",
        [arrivalId],
      )
    ).rows[0];
    const expected = latest?.submitted_at ? latest.id : null;
    if (expected !== attemptId)
      throw new AppError(409, "new_attempt", "There are new answers. Reload this line before marking it.");
    const at = [arrivalId, expected ?? "no-quiz"];
    await tx.query("INSERT INTO desk_actions(arrival_id,context) VALUES ($1,$2) ON CONFLICT DO NOTHING", at);
    const current = (
      await tx.query<{ revision: number; last_action: string }>(
        "SELECT revision,last_action FROM desk_actions WHERE arrival_id=$1 AND context=$2",
        at,
      )
    ).rows[0];
    // The same press twice, on a bad connection for example: it is done already.
    if (current.revision === expectedRevision + 1 && current.last_action === action) return;
    if (current.revision !== expectedRevision)
      throw new AppError(409, "desk_changed", "This desk line has changed. Reload it before changing its state.");
    if (action === "undo")
      await tx.query(
        `UPDATE desk_actions SET message_sent_at=CASE WHEN settled_at IS NOT NULL THEN message_sent_at ELSE NULL END,sent_by=CASE WHEN settled_at IS NOT NULL THEN sent_by ELSE '' END,settled_at=NULL,settled_by='',outcome='' WHERE arrival_id=$1 AND context=$2`,
        at,
      );
    if (action === "sent")
      await tx.query("UPDATE desk_actions SET message_sent_at=$4,sent_by=$3 WHERE arrival_id=$1 AND context=$2", [
        ...at,
        initials.trim(),
        this.now().toISOString(),
      ]);
    if (closing.includes(action))
      await tx.query(
        "UPDATE desk_actions SET settled_at=$5,settled_by=$3,outcome=$4 WHERE arrival_id=$1 AND context=$2",
        [...at, initials.trim(), action, this.now().toISOString()],
      );
    await tx.query("UPDATE desk_actions SET revision=revision+1,last_action=$3 WHERE arrival_id=$1 AND context=$2", [
      ...at,
      action,
    ]);
  });
}

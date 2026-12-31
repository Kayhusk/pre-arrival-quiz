import { AppError, getBuilding } from "./config.ts";
import { deskRows } from "./desk-rows.ts";
import { dayInZone } from "./dates.ts";
import type { DeskRow, Quiz } from "./model.ts";
import type { Store } from "./store.ts";
import { deskQuery, type DeskRecord } from "./store-queries.ts";
import {
  withUpdates,
  recordMessage,
  rememberRules,
  shownDraft,
  type MessageCopy,
  type CopyReference,
} from "./store-updates.ts";
import { t } from "./text.ts";

export async function desk(this: Store, buildingId: string, today?: string, origin = ""): Promise<DeskRow[]> {
  return (await this.deskWithReviews(buildingId, today, origin)).rows;
}

export async function deskWithReviews(this: Store, buildingId: string, today?: string, origin = "") {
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
  return withUpdates(
    this,
    buildingId,
    rows,
    currentRules,
    quizzes,
    (updates, changesSince) =>
      deskRows(rows, {
        building,
        changesSince,
        currentQuiz,
        quizzes,
        currentRules,
        now,
        today: today ?? dayInZone(building.timeZone, now),
        updates,
      }),
    origin,
  );
}

const closing = ["arranged", "not_about"];
export async function mark(
  this: Store,
  arrivalId: string,
  attemptId: string | null,
  action: string,
  initials: string,
  expectedRevision: number,
  copy?: MessageCopy | CopyReference,
  knownRulesHash?: string | null,
) {
  if (!["sent", "undo", ...closing].includes(action))
    throw new AppError(400, "invalid_action", "Choose sent, arranged, not_about or undo.");
  if (typeof initials !== "string" || !/^[\p{L}0-9 .-]{0,20}$/u.test(initials.trim()))
    throw new AppError(400, "invalid_initials", "Initials are optional, up to 20 characters.");
  if (attemptId !== null && typeof attemptId !== "string")
    throw new AppError(400, "missing_attempt", "Include attemptId, or null for a guest who has not sent answers.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    throw new AppError(400, "missing_action_revision", "Include the desk revision shown on this row.");
  const arrival = (
    await this.db.query<{ building_id: string }>("SELECT building_id FROM arrivals WHERE id=$1", [arrivalId])
  ).rows[0];
  if (!arrival) throw new AppError(404, "arrival_not_found", "That arrival is not available.");
  if (action === "sent" && !copy)
    copy = (await this.desk(arrival.building_id)).find((row) => row.arrival.id === arrivalId)!.updates!.copy;
  // HTTP callers read the address before their idempotency transaction starts.
  let currentHash = knownRulesHash;
  if (["sent", "arranged"].includes(action) && knownRulesHash === undefined) {
    const page = await this.rules(arrival.building_id);
    currentHash = await rememberRules(this.db, arrival.building_id, page, this.now());
  }
  if (action === "arranged" && !copy) copy = { kind: "message", pageHash: currentHash! };
  await this.db.transaction(async (tx) => {
    const shown =
      copy && "draftId" in copy
        ? await shownDraft(tx, arrivalId, arrival.building_id, copy as CopyReference)
        : action === "sent"
          ? await shownDraft(tx, arrivalId, arrival.building_id, { draftId: "" })
          : (copy as MessageCopy | undefined);
    if (!(await tx.query("SELECT id FROM arrivals WHERE id=$1 FOR UPDATE", [arrivalId])).rows.length)
      throw new AppError(404, "arrival_not_found", "That arrival is not available.");
    if (["sent", "arranged"].includes(action) && !shown?.pageHash)
      throw new AppError(409, "rules_unread", t("desk.did.unread"));
    if (
      ["sent", "arranged"].includes(action) &&
      !(
        await tx.query("SELECT hash FROM rule_pages WHERE building_id=$1 AND hash=$2", [
          arrival.building_id,
          shown!.pageHash,
        ])
      ).rows.length
    )
      throw new AppError(409, "desk_changed", t("updates.reload"));
    const latest = (
      await tx.query<{ id: string; submitted_at: string | null }>(
        "SELECT id,submitted_at FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1",
        [arrivalId],
      )
    ).rows[0];
    const expected = latest?.submitted_at ? latest.id : null;
    const invitation = action === "sent" && shown?.kind === "invite";
    if (expected !== attemptId && !invitation)
      throw new AppError(409, "new_attempt", "There are new answers. Reload this line before marking it.");
    const at = [arrivalId, invitation ? "no-quiz" : (expected ?? "no-quiz")];
    await tx.query("INSERT INTO desk_actions(arrival_id,context) VALUES ($1,$2) ON CONFLICT DO NOTHING", at);
    const current = (
      await tx.query<{ revision: number; last_action: string; outcome: string; settled_at: string | null }>(
        "SELECT revision,last_action,outcome,settled_at FROM desk_actions WHERE arrival_id=$1 AND context=$2",
        at,
      )
    ).rows[0];
    if (current.revision !== expectedRevision) {
      // An actual, previously unrecorded copy is evidence, not a request to overwrite a colleague's arrangement.
      const last =
        action === "sent"
          ? (
              await tx.query<{ page_hash: string | null }>(
                "SELECT page_hash FROM desk_journal WHERE arrival_id=$1 AND undone_at IS NULL AND kind=ANY($2::text[]) ORDER BY recorded_at DESC,sequence DESC LIMIT 1",
                [arrivalId, ["message", "invite"]],
              )
            ).rows[0]
          : null;
      if (!(
        action === "sent" &&
        shown?.pageHash &&
        expectedRevision < current.revision &&
        shown.pageHash !== currentHash &&
        shown.pageHash !== last?.page_hash
      )) {
        if (current.revision === expectedRevision + 1 && current.last_action === action) return;
        throw new AppError(409, "desk_changed", "This desk line has changed. Reload it before changing its state.");
      }
    }
    const reversed = await recordMessage(
      tx,
      arrivalId,
      arrival.building_id,
      at[1],
      shown,
      action,
      initials.trim(),
      this.now(),
      current.outcome,
      !!current.settled_at,
    );
    if (action === "sent")
      await tx.query(
        "UPDATE desk_actions SET message_sent_at=$4,sent_by=$3,outcome=CASE WHEN revision=$6 AND outcome='reopened' AND $5='message' THEN '' ELSE outcome END WHERE arrival_id=$1 AND context=$2",
        [...at, initials.trim(), this.now().toISOString(), shown!.kind, expectedRevision],
      );
    if (closing.includes(action))
      await tx.query(
        "UPDATE desk_actions SET settled_at=$5,settled_by=$3,outcome=$4 WHERE arrival_id=$1 AND context=$2",
        [...at, initials.trim(), action, this.now().toISOString()],
      );
    if (action === "undo" && reversed) {
      const delivery = ["message", "invite"].includes(reversed.kind);
      const last = (
        await tx.query<{ recorded_at: string; recorded_by: string; kind: string }>(
          `SELECT recorded_at::text,recorded_by,kind FROM desk_journal
        WHERE arrival_id=$1 AND context=$2 AND recorded_at IS NOT NULL AND undone_at IS NULL AND kind=ANY($3::text[])
        ORDER BY recorded_at DESC,sequence DESC LIMIT 1`,
          [arrivalId, reversed.context, delivery ? ["message", "invite"] : ["arranged", "not_about", "settled"]],
        )
      ).rows[0];
      if (delivery)
        await tx.query(
          "UPDATE desk_actions SET message_sent_at=$3,sent_by=$4,outcome=CASE WHEN outcome='reopened' THEN outcome ELSE $5 END WHERE arrival_id=$1 AND context=$2",
          [arrivalId, reversed.context, last?.recorded_at ?? null, last?.recorded_by ?? "", reversed.priorOutcome],
        );
      else
        await tx.query(
          "UPDATE desk_actions SET settled_at=$3,settled_by=$4,outcome=$5 WHERE arrival_id=$1 AND context=$2",
          [
            arrivalId,
            reversed.context,
            current.outcome === "reopened" || reversed.priorOutcome === "reopened" ? null : (last?.recorded_at ?? null),
            current.outcome === "reopened" || reversed.priorOutcome === "reopened" ? "" : (last?.recorded_by ?? ""),
            current.outcome === "reopened" || reversed.priorOutcome === "reopened"
              ? "reopened"
              : last?.kind === "settled"
                ? ""
                : (last?.kind ?? ""),
          ],
        );
    }
    if (action === "undo")
      await tx.query(
        "UPDATE desk_actions SET outcome='' WHERE arrival_id=$1 AND context=$2 AND outcome='reopened' AND NOT EXISTS (SELECT 1 FROM guest_replies WHERE attempt_id=$2 AND reply='help')",
        at,
      );
    await tx.query("UPDATE desk_actions SET revision=revision+1,last_action=$3 WHERE arrival_id=$1 AND context=$2", [
      ...at,
      action,
    ]);
  });
}

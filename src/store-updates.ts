import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding } from "./config.ts";
import type { Queries } from "./database.ts";
import { sourceHash } from "./rules.ts";
import {
  dependsOnTrip,
  forStay,
  isDue,
  newest,
  movedPlace,
  ruleChanges,
  sameRule,
  type Edit,
  type RuleChange,
  type RuleDecision,
} from "./rule-changes.ts";
import type { DeskRow, Quiz } from "./model.ts";
import type { Store } from "./store.ts";
import { addDays, dayInZone } from "./dates.ts";
import { listed, t } from "./text.ts";
import type { DeskRecord } from "./store-queries.ts";
import { demoArrival } from "./demo-date.ts";
import { asksForHelp, helpTopics } from "./message.ts";
import { isYes } from "./stay.ts";
import type { RulesState } from "./rule-source.ts";
import { rememberPageCheck, pendingPageChecks, type PageCheck } from "./page-checks.ts";

/** An edit a message didn't carry, and the page this guest still has for it. */
export type LeftOut = Edit & { page: string };
export type MessageRecord = {
  id: string;
  pageHash: string | null;
  kind: "message" | "invite" | "arranged" | "not_about" | "settled";
  context: string;
  priorOutcome: string;
  leftOut: LeftOut[];
  recordedAt: string | null;
  recordedBy: string;
  undoneAt: string | null;
};
export type MessageCopy = {
  pageHash: string | null;
  kind: "message" | "invite";
  leftOut?: LeftOut[];
  draftId?: string;
};
export type CopyReference = { draftId: string };
export type Updates = {
  changes: RuleChange[];
  observed?: RuleChange[];
  baselineHash: string | null;
  pageHash: string;
  copy: MessageCopy;
  history: MessageRecord[];
  arrangementNeedsCheck?: boolean;
  pageChecks?: PageCheck[];
};
type Page = { hash: string; body: string; seenAt: string; decisions: RuleDecision[] };
const columns = `id,page_hash AS "pageHash",kind,context,prior_outcome AS "priorOutcome",left_out AS "leftOut",recorded_at::text AS "recordedAt",recorded_by AS "recordedBy",undone_at::text AS "undoneAt"`;

export async function rememberPage(db: Queries, buildingId: string, body: string, now: Date) {
  const hash = sourceHash(body);
  await db.query(
    `INSERT INTO rule_pages(building_id,hash,body,seen_at) VALUES ($1,$2,$3,$4) ON CONFLICT(building_id,hash) DO UPDATE SET seen_at=EXCLUDED.seen_at`,
    [buildingId, hash, body, now.toISOString()],
  );
  return hash;
}

/** Keep the real read time; an outage cannot turn a quiz into a newly seen page. */
export async function rememberRules(db: Queries, buildingId: string, page: RulesState, now: Date) {
  const at = page.recordedAt ?? (!page.cached ? now.toISOString() : null);
  if (page.confirmed === false || !at) return undefined;
  return rememberPage(db, buildingId, page.text, new Date(at));
}

/** Something was arranged with this guest, and a rule about what they bring has changed since. */
export function checksArrangement(row: DeskRow, changes: RuleChange[]) {
  const brings = (topicId: string) => dependsOnTrip(topicId) && isYes(row.attempt?.stay?.[topicId]?.answer);
  return (
    row.actions.outcome === "arranged" &&
    !!row.actions.settledAt &&
    changes.some((change) => isDue(change) && change.topics.some(brings))
  );
}

export function updateMessage(row: DeskRow, changes: RuleChange[]) {
  const building = getBuilding(row.arrival.buildingId),
    onlyHasLink = !row.attempt?.submittedAt,
    paragraphs = changeParagraphs(changes, onlyHasLink);
  if (!paragraphs.length) return row.message;
  const help = helpTopics(row),
    toldBefore = row.updates!.history.filter((mark) => !mark.undoneAt && mark.pageHash).length > 1;
  return [
    t("message.hello", { name: row.arrival.guestName, desk: building.desk, building: building.name }),
    onlyHasLink ? t(toldBefore ? "updates.link.again" : "updates.link.changed") : "",
    ...paragraphs,
    `${t("updates.read")}\n/rules/${building.id}`,
    asksForHelp(row)
      ? t(help.length ? "message.help" : "message.help.any", { topics: listed(help) })
      : t(checksArrangement(row, changes) ? "updates.arrangement.ask" : "updates.reply"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The changes as a guest reads them, under the headings of the rules page. */
export function changeParagraphs(changes: RuleChange[], onlyHasLink = false) {
  const texts = new Map<string, RuleChange[]>();
  for (const change of changes.filter(isDue)) {
    const label = changeLabel(change);
    texts.set(label, [...(texts.get(label) ?? []), change]);
  }
  return [...texts].map(([label, some]) => {
    const added = some.filter((change) => !change.unit.before && change.unit.after),
      removed = some.filter((change) => !change.unit.after),
      changed = some.filter((change) => change.unit.before && change.unit.after),
      describe = (change: RuleChange) => changeText(change, onlyHasLink);
    const paragraphs =
      added.length && removed.length
        ? [
            ...changed.map(describe),
            [t("updates.now"), ...added.map((change) => change.after)].join("\n"),
            ...removed.map(describe),
          ]
        : some.map(describe);
    return `${label}\n${paragraphs.join("\n\n")}`;
  });
}

function changeText({ before, after, unit, earlier, conditional, wordingOnly }: RuleChange, onlyHasLink: boolean) {
  // A removal's surviving context is the same prefix in both quotes; only its suffix was removed.
  if (!unit.after)
    return [
      after,
      t(wordingOnly ? "updates.earlier" : after ? "updates.removed.part" : "updates.removed.message", {
        before: before.slice(after.length).trim(),
      }),
    ]
      .filter(Boolean)
      .join("\n");
  // Nobody knows whether this guest read the old rule behind the link, so they only read what holds now.
  if (onlyHasLink && after)
    return [after, earlier && t("updates.earlier", { before: earlier })].filter(Boolean).join("\n");
  if (before && !wordingOnly) return `${t("updates.before")}: ${before}\n${t("updates.now")}: ${after}`;
  return conditional.length || wordingOnly ? after : t("updates.added.message", { after });
}

export const changeHeading = (change: RuleChange) => change.heading || t("updates.house");
/** The heading, and "If you come by car" for somebody who hasn't said so. */
export const changeLabel = (change: RuleChange) =>
  [changeHeading(change), change.conditional.map(conditionLabel).join(" / ")].filter(Boolean).join(" · ");

function conditionLabel(topicId: string) {
  const labels = { parking: "updates.if.parking", pets: "updates.if.pets", visitors: "updates.if.visitors" } as const;
  return t(labels[topicId as keyof typeof labels] ?? "updates.if.unknown");
}

/** What each guest still has to hear: today's page against the page they have in hand. Opening the desk never records a message. */
export async function withUpdates(
  store: Store,
  buildingId: string,
  records: DeskRecord[],
  source: RulesState,
  quizzes: Map<string, Quiz>,
  render: (updates: Map<string, Updates>) => DeskRow[],
  origin = "",
) {
  const current = source.text,
    comparable = source.confirmed !== false,
    now = store.now(),
    hash = sourceHash(current);
  if (records.length) await rememberRules(store.db, buildingId, source, now);
  const pages = (
    await store.db.query<Page>(
      `SELECT hash,body,seen_at::text AS "seenAt",decisions FROM rule_pages WHERE building_id=$1 ORDER BY seen_at DESC`,
      [buildingId],
    )
  ).rows;
  const history = (
    await store.db.query<MessageRecord & { arrivalId: string }>(
      `SELECT ${columns},arrival_id AS "arrivalId" FROM desk_journal WHERE building_id=$1 AND recorded_at IS NOT NULL ORDER BY recorded_at DESC,sequence DESC`,
      [buildingId],
    )
  ).rows;
  const decisions = pages.flatMap((page) => page.decisions),
    bodies = new Map(pages.map((page) => [page.hash, page.body]));
  for (const quiz of quizzes.values()) bodies.set(quiz.rulesHash, quiz.rulesText);

  const changesSince = comparison(bodies, current, decisions),
    lastWeek = addDays(dayInZone(getBuilding(buildingId).timeZone, now), -config.pastDays),
    houseQuiz = [...quizzes.values()].find((quiz) => quiz.buildingId === buildingId),
    observed = comparable ? changesSince(pages.find((page) => page.hash !== hash)?.hash ?? houseQuiz?.rulesHash) : [];
  const earlier = pages.find((page) => page.hash !== hash),
    previous = earlier?.body ?? houseQuiz?.rulesText;
  if (comparable && previous !== undefined)
    await rememberPageCheck(store.db, buildingId, previous, current, earlier?.seenAt);
  const pageChecks = await pendingPageChecks(store.db, buildingId);
  const updates = new Map<string, Updates>();
  for (const { arrival, attempt } of records) {
    const messages = history.filter((record) => record.arrivalId === arrival.id),
      finished = attempt?.submittedAt
        ? { from: attempt.startedAt, at: attempt.submittedAt, page: quizzes.get(attempt.quizId)!.rulesHash }
        : null,
      inHand = messageInHand(messages, finished),
      baselineHash = inHand?.pageHash ?? finished?.page ?? null,
      stillShown = demoArrival(arrival, now).arrivalDate >= lastWeek;
    const open = stillShown && comparable ? stillOpen(messages, finished, inHand, changesSince, bodies, current) : [],
      changes = open.map(({ change }) => forStay(change, finished ? attempt!.stay : null));
    updates.set(arrival.id, {
      changes,
      observed,
      pageChecks,
      baselineHash,
      pageHash: hash,
      copy: {
        kind: finished ? "message" : "invite",
        pageHash: comparable ? hash : null,
        leftOut: changes.flatMap((change, i) => (isDue(change) ? [] : [{ page: open[i].page, ...change.unit }])),
      },
      history: messages,
    });
  }
  const rows = render(updates);
  const drafts: unknown[] = [];
  for (const row of rows) {
    const copy = row.updates!.copy;
    // A whole current quote can carry a sentence whose own edit was skipped. Earlier quotes don't count.
    const delivered = row.updates!.changes.filter(isDue);
    copy.leftOut = copy.leftOut?.filter(
      (omitted) =>
        !omitted.after ||
        !delivered.some((change) =>
          omitted.after
            .split("\n")
            .every((key) =>
              change.quotedNow.some((sentence) => sentence.place === omitted.place && sentence.key === key),
            ),
        ),
    );
    copy.draftId = sourceHash(JSON.stringify([row.arrival.id, row.actions.revision, row.attempt?.id, copy]));
    drafts.push(copy.draftId, row.arrival.id, buildingId, JSON.stringify(copy));
    const arranged = row.updates!.history.find((mark) => !mark.undoneAt && mark.kind === "arranged"),
      then = arranged?.pageHash ? bodies.get(arranged.pageHash) : undefined;
    // Without the desk's presses: whoever needn't be told may still have an arrangement to check.
    row.updates!.arrangementNeedsCheck =
      then !== undefined && checksArrangement(row, ruleChanges(then, current, row.attempt?.stay ?? null));
    if (origin) row.message = row.message.replaceAll(/(?<=\s)\/(guest|rules)\//g, `${origin}/$1/`);
  }
  if (rows.length) {
    const values = rows.map((_, i) => `(${[1, 2, 3, 4].map((n) => `$${i * 4 + n}`).join(",")})`).join(",");
    await store.db.query(
      `INSERT INTO desk_drafts(id,arrival_id,building_id,copy) VALUES ${values} ON CONFLICT(id) DO NOTHING`,
      drafts,
    );
  }
  return rows;
}

/** Everything that changed since a page, compared once however many guests have that page in hand. */
function comparison(bodies: Map<string, string>, current: string, decisions: RuleDecision[]) {
  const compared = new Map<string, RuleChange[]>();
  return (pageHash = "") => {
    const body = bodies.get(pageHash);
    if (body === undefined) return [];
    const changes = compared.get(pageHash) ?? ruleChanges(body, current, null, decisions, true);
    compared.set(pageHash, changes);
    return changes;
  };
}

type Finished = { from: string; at: string; page: string } | null;

/** What changed since the page in hand, except that a rule the last message left out counts from the page before. */
function stillOpen(
  messages: MessageRecord[],
  finished: Finished,
  inHand: MessageRecord | undefined,
  changesSince: (page: string) => RuleChange[],
  bodies: Map<string, string>,
  current: string,
) {
  const share = (a: string, b: string) => !!a && a.split("\n").some((key) => b.split("\n").includes(key)),
    since = (page: string) => changesSince(page).map((change) => ({ change, page })),
    left = inHand?.leftOut ?? [],
    // This guest never had the wording that such a rule was changed from.
    follows = (rule: LeftOut, change: RuleChange) =>
      rule.place === change.unit.place &&
      (share(rule.after, change.unit.before) || (!rule.after && share(rule.before, change.unit.after))),
    unknown = ({ change }: { change: RuleChange }) => left.some((rule) => follows(rule, change)),
    base = since(inHand?.pageHash ?? finished?.page ?? "");
  const open = base.filter((one) => !unknown(one));
  const add = (one: (typeof open)[number]) => {
    if (!open.some(({ change }) => change.id === one.change.id)) open.push(one);
  };
  for (const rule of left) {
    const next = base.find(({ change }) => follows(rule, change)),
      today = next ? next.change.unit.after : rule.after,
      place = movedPlace(bodies.get(inHand!.pageHash!) ?? "", current, rule);
    since(rule.page)
      .filter(
        ({ change }) =>
          change.unit.place === place &&
          (share(today, change.unit.after) || (!change.unit.after && share(rule.before, change.unit.before))),
      )
      .map((one) => ({ ...one, change: { ...one.change, leftOutOfMessage: true } }))
      .forEach(add);
  }
  // A message sent while they still answered a quiz made from an older page: they have read both.
  const during = inHand && finished && Date.parse(inHand.recordedAt!) < Date.parse(finished.at);
  if (during)
    since(finished.page)
      .filter((one) => !open.some(({ change }) => sameRule(change.unit, one.change.unit)))
      .forEach(add);
  return open;
}

/** The newest message that counts for this guest, unless they finished their quiz after it. */
function messageInHand(messages: MessageRecord[], finished: Finished) {
  const counts = (mark: MessageRecord) =>
      mark.kind === "message" ||
      (mark.kind === "invite" &&
        (!finished ||
          (Date.parse(mark.recordedAt!) >= Date.parse(finished.from) &&
            Date.parse(mark.recordedAt!) < Date.parse(finished.at)))),
    latest = messages.find((mark) => !mark.undoneAt && mark.pageHash && counts(mark));
  return !finished ||
    (latest &&
      (Date.parse(latest.recordedAt!) >= Date.parse(finished.at) ||
        Date.parse(latest.recordedAt!) >= Date.parse(finished.from)))
    ? latest
    : undefined;
}

/** Resolve only metadata that this server saved for this booking's shown copy. */
export async function shownDraft(
  tx: Queries,
  arrivalId: string,
  buildingId: string,
  reference: CopyReference,
): Promise<MessageCopy> {
  const row =
    reference.draftId &&
    (
      await tx.query<{ copy: MessageCopy }>(
        "SELECT copy FROM desk_drafts WHERE id=$1 AND arrival_id=$2 AND building_id=$3",
        [reference.draftId, arrivalId, buildingId],
      )
    ).rows[0];
  if (!row) throw new AppError(409, "desk_changed", t("updates.reload"));
  return row.copy;
}

/** Record the version displayed, including a copy from an earlier page. The caller holds the booking's lock and revision. */
export async function recordMessage(
  tx: Queries,
  arrivalId: string,
  buildingId: string,
  context: string,
  copy: MessageCopy | undefined,
  action: string,
  initials: string,
  now: Date,
  priorOutcome = "",
  includeArrangement = true,
) {
  if (action === "undo") {
    return (
      (
        await tx.query<MessageRecord>(
          `UPDATE desk_journal SET undone_at=$2 WHERE id=(SELECT id FROM desk_journal
      WHERE arrival_id=$1 AND recorded_at IS NOT NULL AND undone_at IS NULL AND ($3::boolean OR kind<>'invite') AND ($4::boolean OR kind IN ('message','invite'))
      ORDER BY recorded_at DESC,sequence DESC LIMIT 1) RETURNING ${columns}`,
          [arrivalId, now.toISOString(), context === "no-quiz", includeArrangement],
        )
      ).rows[0] ?? null
    );
  }
  await tx.query(
    `INSERT INTO desk_journal(id,arrival_id,building_id,page_hash,kind,context,recorded_at,recorded_by,prior_outcome,left_out)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      randomUUID(),
      arrivalId,
      buildingId,
      action === "sent" || action === "arranged" ? copy!.pageHash : null,
      action === "sent" ? copy!.kind : action,
      context,
      now.toISOString(),
      initials,
      priorOutcome,
      JSON.stringify(action === "sent" ? (copy!.leftOut ?? []) : []),
    ],
  );
  return null;
}

/** Keeps a press of "Tell everybody" or "Tell nobody". Undo takes that press away, and the one before it holds again. */
export async function setAudience(
  this: Store,
  buildingId: string,
  pageHash: string,
  id: string,
  undo = false,
  audience: RuleDecision["audience"] = "nobody",
) {
  getBuilding(buildingId);
  await this.db.transaction(async (tx) => {
    const pages = (
      await tx.query<Page>("SELECT hash,body,decisions FROM rule_pages WHERE building_id=$1 FOR UPDATE", [buildingId])
    ).rows;
    const save = (page: Page, decisions: RuleDecision[]) =>
      tx.query("UPDATE rule_pages SET decisions=$3 WHERE building_id=$1 AND hash=$2", [
        buildingId,
        page.hash,
        JSON.stringify(decisions),
      ]);
    const unknown = new AppError(400, "unknown_change", "That rule comparison is not available.");
    if (undo) {
      const meant = (press: RuleDecision) => press.id === id || (press.edit === id && press.audience === audience),
        press = newest(pages.flatMap((page) => page.decisions.filter(meant)));
      if (!press) throw unknown;
      const page = pages.find((page) => page.decisions.includes(press))!;
      return save(
        page,
        page.decisions.filter((other) => other !== press),
      );
    }
    const quizzes = (
      await tx.query<{ definition: Quiz }>("SELECT definition FROM quiz_versions WHERE building_id=$1", [buildingId])
    ).rows;
    const copies = new Set([...pages.map((page) => page.body), ...quizzes.map((row) => row.definition.rulesText)]);
    const page = pages.find((page) => page.hash === pageHash);
    const found =
      page &&
      findEdit(
        [...copies],
        page.body,
        id,
        pages.flatMap((page) => page.decisions),
      );
    if (!found) throw unknown;
    const press = { ...found, id: randomUUID(), edit: id, audience, at: this.now().toISOString() };
    await save(page, [press, ...page.decisions]);
  });
}

/** The edit behind a change, with every older wording of the rule that a guest may still have. */
function findEdit(copies: string[], today: string, id: string, decisions: RuleDecision[]): Edit | undefined {
  for (const copy of copies) {
    const edit = ruleChanges(copy, today, null, decisions).find((change) => change.id === id)?.unit;
    if (!edit) continue;
    // A rule that is gone today had its last wording in this copy.
    const newestPage = edit.after ? today : copy;
    const older = copies
      .flatMap((other) => ruleChanges(other, newestPage, null, decisions))
      .filter((change) => sameRule(change.unit, edit))
      .map((change) => change.unit.before);
    return { ...edit, before: [edit.before, ...older].join("\n") };
  }
}

export async function audienceDecisions(db: Queries, buildingId: string) {
  return (
    await db.query<{ decisions: RuleDecision[] }>("SELECT decisions FROM rule_pages WHERE building_id=$1", [buildingId])
  ).rows.flatMap((row) => row.decisions);
}

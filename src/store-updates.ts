import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding } from "./config.ts";
import type { Queries } from "./database.ts";
import { sourceHash } from "./rules.ts";
import {
  dependsOnTrip,
  tripTopic,
  readerUnion,
  readers,
  forStay,
  isDue,
  holdIncompleteQuotes,
  headingRateLines,
  movedPlace,
  editId,
  pageRules,
  contextOf,
  placeOf,
  readerId,
  quoteLines,
  ruleChanges,
  ruleKey,
  sameRule,
  type Edit,
  type RuleChange,
  type RuleDecision,
  type Reader,
} from "./rule-changes.ts";
import type { DeskRow, Quiz } from "./model.ts";
import type { Store } from "./store.ts";
import { addDays, dayInZone } from "./dates.ts";
import { listed, t } from "./text.ts";
import type { DeskRecord } from "./store-queries.ts";
import { demoArrival } from "./demo-date.ts";
import { asksForHelp, helpTopics, ruleUpdateGreeting } from "./message.ts";
import { audienceDecisions, saveDecision } from "./rule-readers.ts";
export { audienceDecisions };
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
export type Review = RuleChange & {
  pageHash: string;
  arrivals: Record<Reader, string[]>;
  includesUnanswered?: boolean;
  /** Trip exclusions still apply when a guest's copy already matches today's page. */
  excludedFor: Record<string, string[]>;
  addedInSameSave: string[];
};
export type Updates = {
  changes: RuleChange[];
  observed?: RuleChange[];
  baselineHash: string | null;
  /** Sentences in the guest's saved version, excluding anything left out. */
  covered?: ReadonlySet<string>;
  /** Words covered by an earlier copy before the latest recorded message. */
  previouslyCovered?: ReadonlySet<string>;
  baselineKind?: "message" | "invite" | "quiz";
  pageHash: string;
  copy: MessageCopy;
  history: MessageRecord[];
  arrangementNeedsCheck?: boolean;
  pageChecks?: PageCheck[];
};
type Waiting = LeftOut & { addedInSameSave?: string[] };
type Page = { hash: string; body: string; seenAt: string; waiting: Waiting[]; decisions: RuleDecision[] };
export async function savedRules(db: Queries, buildingId: string) {
  const pages = await db.query<{ body: string }>(
    "SELECT body FROM rule_pages WHERE building_id=$1 ORDER BY seen_at DESC,reading_order DESC",
    [buildingId],
  );
  return pages.rows.map((page) => page.body);
}
const columns = `id,page_hash AS "pageHash",kind,context,prior_outcome AS "priorOutcome",left_out AS "leftOut",recorded_at::text AS "recordedAt",recorded_by AS "recordedBy",undone_at::text AS "undoneAt"`;

export async function rememberPage(db: Queries, buildingId: string, body: string, now: Date) {
  const hash = sourceHash(body);
  await db.query(
    `INSERT INTO rule_pages(building_id,hash,body,seen_at) VALUES ($1,$2,$3,$4) ON CONFLICT(building_id,hash) DO UPDATE SET seen_at=EXCLUDED.seen_at,reading_order=EXCLUDED.reading_order`,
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
  const brings = (topicId: string) => dependsOnTrip(topicId) && isYes(row.attempt?.stay?.[tripTopic(topicId)]?.answer);
  return (
    row.actions.outcome === "arranged" &&
    !!row.actions.settledAt &&
    changes.some((change) => isDue(change) && change.topics.some(brings))
  );
}

export function updateMessage(row: DeskRow, changes: RuleChange[], today: string) {
  const building = getBuilding(row.arrival.buildingId),
    onlyHasLink = !row.attempt?.submittedAt,
    paragraphs = changeParagraphs(changes, onlyHasLink);
  if (!paragraphs.length) return row.message;
  const help = helpTopics(row);
  return [
    ruleUpdateGreeting(
      t("message.hello", { name: row.arrival.guestName, desk: building.desk, building: building.name }),
      row.arrival.arrivalDate,
      today,
    ),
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
export function changePieces(changes: RuleChange[], onlyHasLink = false) {
  const texts = new Map<string, RuleChange[]>();
  for (const change of changes.filter(isDue)) {
    const label = JSON.stringify([changeLabel(change), change.heading]);
    texts.set(label, [...(texts.get(label) ?? []), change]);
  }
  const groups = [...texts.values()].flatMap((some) => {
    if (!some.every((change) => change.newListItem)) return [some];
    const lists = new Map<string, RuleChange[]>();
    for (const change of some) {
      const key = JSON.stringify(change.introduction?.lines ?? []);
      lists.set(key, [...(lists.get(key) ?? []), change]);
    }
    return [...lists.values()];
  });
  return groups.map((some) => {
    const current = quoteLines(some.flatMap((change) => change.quotedNow));
    const source = current.startsWith(some[0].heading + ":\n") ? undefined : some[0];
    return { label: changeLabel(some[0]), source: source ? changeSource(source) : "", ...pieceText(some, onlyHasLink) };
  });
}

/** Text messages keep earlier words beside the current piece; guest pages may fold them. */
export const changeParagraphs = (changes: RuleChange[], onlyHasLink = false) =>
  changePieces(changes, onlyHasLink).map((piece) =>
    [piece.label, piece.message, piece.source].filter(Boolean).join("\n"),
  );

function pieceText(changes: RuleChange[], onlyHasLink: boolean) {
  const removed = changes.filter((change) => !change.unit.after || (onlyHasLink && change.replaced));
  const before = !onlyHasLink
    ? quoteLines(changes.filter((c) => c.unit.after && c.before && !c.wordingOnly).flatMap((c) => c.beforeLines))
    : "";
  const added = changes.every((change) => change.newListItem);
  const introduction = added ? changes[0].introduction : undefined;
  const shown = changes.flatMap((change) =>
    change.currentContextOnly ||
    (!change.unit.after && change.removedUnder && ruleKey(change.after) === ruleKey(change.removedUnder))
      ? []
      : change.quotedNow.filter((line) => !introduction?.lines.includes(line.order)),
  );
  const after = quoteLines(shown, !!introduction);
  const gone = removed.map((change) =>
    t(change.removedUnder ? "updates.removed.under" : "updates.removed.message", {
      before: change.removed ?? change.replaced ?? change.before,
      under: change.removedUnder ?? "",
    }),
  );
  const context = after.includes("\n") || changes.some((change) => !!change.unit.context);
  const newList =
    changes.every((change) => !change.unit.before && !!change.unit.after && !change.wordingOnly) &&
    changes.some((change) => change.lists.length);
  const current = !after
    ? ""
    : added
      ? `${introduction ? t("updates.new.under", { under: introduction.text }) : t("updates.new") + ":"}\n${after}`
      : newList && !onlyHasLink
        ? `${t("updates.added.message", { after: "" }).trim()}\n${after}`
        : removed.length || before || (!onlyHasLink && context)
          ? `${t("updates.now")}:${after.includes("\n") || removed.length ? "\n" : " "}${after}`
          : onlyHasLink || context || changes.some((c) => c.conditional.length || c.wordingOnly)
            ? after
            : t("updates.added.message", { after });
  const earlier = onlyHasLink
    ? [...new Set(changes.map((change) => change.earlier).filter(Boolean))].map((before) =>
        t("updates.earlier", { before: before! }),
      )
    : [];
  const rest = changes
    .flatMap((change) => change.lists)
    .some((list) =>
      list.items.some((paragraph) => !shown.some((line) => line.list === list.id && line.paragraph === paragraph)),
    )
    ? t("updates.list.rest")
    : "";
  if (rest && !current && gone.length) gone[gone.length - 1] += "\n" + rest;
  const text = [...gone, current && [current, rest].filter(Boolean).join("\n"), ...earlier]
    .filter(Boolean)
    .join("\n\n");
  const message = [
    ...gone,
    [
      before && `${t("updates.before")}:${before.includes("\n") ? "\n" : " "}${before}`,
      current && [current, rest].filter(Boolean).join("\n"),
    ]
      .filter(Boolean)
      .join("\n"),
    ...earlier,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { before, text, message };
}

export const changeText = (change: RuleChange, onlyHasLink: boolean) => pieceText([change], onlyHasLink).message;

export const changeHeading = (change: RuleChange) => change.heading || t("updates.house");
/** The heading, and "If you come by car" for somebody who hasn't said so. */
export const changeLabel = (change: RuleChange) =>
  change.currentAudience === "everybody"
    ? t("updates.house")
    : [changeHeading(change), change.conditional.map(conditionLabel).join(" / ")].filter(Boolean).join(" - ");

// Keep the location of a line such as "Closed on Mondays" after the news.
export const changeSource = (change: RuleChange) =>
  change.currentAudience === "everybody" && change.heading && change.heading !== t("updates.house")
    ? t("updates.source", { heading: change.heading })
    : "";

function conditionLabel(topicId: string) {
  const labels = {
    "second-car": "updates.if.second-car",
    parking: "updates.if.parking",
    pets: "updates.if.pets",
    visitors: "updates.if.visitors",
  } as const;
  return t(labels[topicId as keyof typeof labels] ?? "updates.if.unknown");
}

/** What each guest still has to hear: today's page against the page they have in hand. Opening the desk never records a message. */
export async function withUpdates(
  store: Store,
  buildingId: string,
  records: DeskRecord[],
  source: RulesState,
  quizzes: Map<string, Quiz>,
  render: (updates: Map<string, Updates>, changesSince: (hash: string) => RuleChange[]) => DeskRow[],
  origin = "",
) {
  const current = source.text,
    comparable = source.confirmed !== false,
    now = store.now(),
    hash = sourceHash(current);
  await rememberRules(store.db, buildingId, source, now);
  const pages = (
    await store.db.query<Page>(
      `SELECT hash,body,seen_at::text AS "seenAt",waiting FROM rule_pages WHERE building_id=$1 ORDER BY seen_at DESC,reading_order DESC`,
      [buildingId],
    )
  ).rows;
  const history = (
    await store.db.query<MessageRecord & { arrivalId: string }>(
      `SELECT ${columns},arrival_id AS "arrivalId" FROM desk_journal WHERE building_id=$1 AND recorded_at IS NOT NULL ORDER BY recorded_at DESC,sequence DESC`,
      [buildingId],
    )
  ).rows;
  const decisions = await audienceDecisions(store.db, buildingId),
    bodies = new Map(pages.map((page) => [page.hash, page.body]));
  for (const quiz of quizzes.values()) bodies.set(quiz.rulesHash, quiz.rulesText);

  const changesSince = comparison(
      bodies,
      current,
      decisions,
      pages.map((p) => p.body),
    ),
    lastWeek = addDays(dayInZone(getBuilding(buildingId).timeZone, now), -config.pastDays),
    houseQuiz = [...quizzes.values()].find((quiz) => quiz.buildingId === buildingId),
    earlier = pages.find((page) => page.hash !== hash),
    previous = earlier?.body ?? houseQuiz?.rulesText;
  // The building also has a baseline, independent of the number of arrivals.
  // Carry unanswered edits exactly like omissions on a guest's copy.
  const outstanding = earlier?.waiting.filter((item) => !decisions.some((d) => d.edit === editId(item))) ?? [];
  const previousHash = earlier?.hash ?? houseQuiz?.rulesHash;
  const comparisons = comparable ? changesInHand(previousHash, outstanding, changesSince, bodies, current) : [];
  const observed = comparisons.map(({ change }) => change);
  // A removed sentence can still apply inside another, rewritten line.
  const replacements = comparable
    ? [
        ...new Set(
          changesSince(previousHash)
            .filter((c) => c.unit.after && c.unit.before !== c.unit.after)
            .map((c) => (c.unit.before ? c.after : c.after.slice(c.before.length).trim())),
        ),
      ]
    : [];
  const addedInSameSave = ({ unit, decision }: RuleChange) => {
    if (unit.after) return [];
    if (decision) return decision.addedInSameSave ?? [];
    const carried = outstanding.find((item) => !item.after && item.place === unit.place && item.before === unit.before);
    return carried ? (carried.addedInSameSave ?? []) : replacements;
  };
  const waiting = comparisons.flatMap(({ page, change }) =>
    change.pending
      ? [{ page, ...change.unit, addedInSameSave: change.unit.after ? undefined : addedInSameSave(change) }]
      : [],
  );
  if (comparable)
    await store.db.query("UPDATE rule_pages SET waiting=$3 WHERE building_id=$1 AND hash=$2 AND waiting<>$3::jsonb", [
      buildingId,
      hash,
      JSON.stringify(waiting),
    ]);
  if (comparable && previous !== undefined)
    await rememberPageCheck(store.db, buildingId, previous, current, earlier?.seenAt);
  const pageChecks = await pendingPageChecks(store.db, buildingId, pages, houseQuiz?.rulesText);
  // An upgraded send has a real time but no saved page. Preserve that uncertainty:
  // offer current, reviewed changes without pretending any known page was delivered.
  // Keep earlier unsent edits when a later save changes the building comparison.
  let unknownChanges: ReturnType<typeof changesInHand> | undefined;
  const changesWithoutPage = () => {
    if (unknownChanges) return unknownChanges;
    const distinct = new Map<string, (typeof comparisons)[number]>();
    for (const one of [
      ...comparisons,
      ...pages.flatMap((page) => changesSince(page.hash).map((change) => ({ page: page.hash, change }))),
    ]) {
      const key = JSON.stringify([
        one.change.unit.place,
        one.change.unit.after || one.change.unit.before,
        one.change.unit.context?.after,
      ]);
      if (!distinct.has(key)) distinct.set(key, one);
    }
    return (unknownChanges = [...distinct.values()]);
  };
  const updates = new Map<string, Updates>();
  const coverage = new Map<string, Set<string>>();
  function coveredBy(page: string | null, omitted: LeftOut[] = []) {
    if (!page) return;
    if (!coverage.has(page)) {
      coverage.set(
        page,
        new Set(
          pageRules(bodies.get(page) ?? "").flatMap((s) => [
            readerId(placeOf(s), s.key),
            readerId(placeOf(s), s.key, contextOf(s)),
          ]),
        ),
      );
    }
    const all = coverage.get(page)!;
    if (!omitted.length) return all;
    const included = new Set(all);
    for (const item of omitted) {
      for (const line of item.members ?? [item])
        for (const key of line.after.split("\n"))
          included.delete(readerId(line.place, key, line.context?.after ?? item.context?.after));
    }
    return included;
  }
  for (const { arrival, attempt } of records) {
    const messages = history.filter((record) => record.arrivalId === arrival.id),
      finished = attempt?.submittedAt
        ? { from: attempt.startedAt, at: attempt.submittedAt, page: quizzes.get(attempt.quizId)!.rulesHash }
        : null,
      inHand = messageInHand(messages, finished),
      baselineHash = inHand?.pageHash ?? finished?.page ?? null,
      unknownCopy =
        !baselineHash && messages.some((mark) => !mark.undoneAt && ["message", "invite"].includes(mark.kind)),
      stillShown = demoArrival(arrival, now).arrivalDate >= lastWeek;
    const open =
        stillShown && comparable
          ? unknownCopy
            ? changesWithoutPage()
            : stillOpen(finished, inHand, changesSince, bodies, current)
          : [],
      changes = open.map(({ change }) => {
        // The clerk answers once, even when a guest never saw the intermediate wording.
        // Preserve this guest's own Before and omission keys.
        const review = observed.find((c) => c.pending && sameRule(c.unit, change.unit));
        return forStay(
          review
            ? {
                ...change,
                pending: true,
                id: review.id,
                ruleId: review.ruleId,
                previousAudience: review.previousAudience,
                revision: review.revision,
              }
            : change,
          finished ? attempt!.stay : null,
        );
      });
    if (!baselineHash && !unknownCopy && stillShown) {
      for (const one of comparisons.filter((o) => o.change.pending)) {
        open.push(one);
        changes.push(one.change);
      }
    }
    holdIncompleteQuotes(changes);
    const previouslyCovered = new Set<string>();
    if (inHand) {
      const earlier = messages
        .slice(messages.findIndex((mark) => mark.id === inHand.id) + 1)
        .filter((mark) => !mark.undoneAt && ["message", "invite"].includes(mark.kind));
      for (const mark of earlier)
        for (const key of coveredBy(mark.pageHash, mark.leftOut) ?? []) previouslyCovered.add(key);
      if (finished && Date.parse(finished.at) <= Date.parse(inHand.recordedAt!))
        for (const key of coveredBy(finished.page) ?? []) previouslyCovered.add(key);
    }
    updates.set(arrival.id, {
      changes,
      observed,
      pageChecks,
      baselineHash,
      covered: coveredBy(baselineHash, inHand?.leftOut),
      previouslyCovered,
      baselineKind: inHand ? (inHand.kind === "message" ? "message" : "invite") : finished ? "quiz" : undefined,
      pageHash: hash,
      copy: {
        kind: finished ? "message" : "invite",
        pageHash: comparable ? hash : null,
        leftOut: changes.flatMap((change, i) => (isDue(change) ? [] : [{ page: open[i].page, ...change.unit }])),
      },
      history: messages,
    });
  }
  const rows = render(updates, changesSince);
  const drafts: unknown[] = [];
  for (const row of rows) {
    const copy = row.updates!.copy;
    // A whole current quote can carry a sentence whose own edit was skipped. Earlier quotes don't count.
    const delivered = row.updates!.changes.filter(isDue);
    copy.leftOut = copy.leftOut?.filter(
      (omitted) =>
        !omitted.after ||
        !delivered.some((change) =>
          (
            omitted.members ??
            omitted.after.split("\n").map((after) => ({ place: omitted.place, after, context: omitted.context }))
          ).every((line) =>
            change.quotedNow.some(
              (sentence) =>
                sentence.place === line.place &&
                sentence.key === line.after &&
                (!omitted.context || sentence.context === (line.context?.after ?? omitted.context.after)),
            ),
          ),
        ),
    );
    copy.draftId = sourceHash(JSON.stringify([row.arrival.id, row.actions.revision, row.attempt?.id, copy]));
    drafts.push(copy.draftId, row.arrival.id, buildingId, JSON.stringify(copy));
    const arranged = row.updates!.history.find((mark) => !mark.undoneAt && mark.kind === "arranged");
    // Without the desk's presses: whoever needn't be told may still have an arrangement to check.
    row.updates!.arrangementNeedsCheck =
      !!arranged?.pageHash &&
      checksArrangement(
        row,
        changesSince(arranged.pageHash).map((change) => forStay(change, row.attempt?.stay ?? null)),
      );
    if (origin) row.message = row.message.replaceAll(/(?<=\s)\/(guest|rules)\//g, `${origin}/$1/`);
  }
  if (rows.length) {
    const values = rows.map((_, i) => `(${[1, 2, 3, 4].map((n) => `$${i * 4 + n}`).join(",")})`).join(",");
    await store.db.query(
      `INSERT INTO desk_drafts(id,arrival_id,building_id,copy) VALUES ${values} ON CONFLICT(id) DO NOTHING`,
      drafts,
    );
  }
  // An unrelated save must not hide a choice that still affects a guest.
  // Use the guest's open edits, including omissions from intervening messages.
  // A building card must never inherit a particular guest's trip answers.
  // A guest's older copy can reveal a pending edit absent from the latest
  // page comparison. Every such edit needs a card the clerk can answer.
  const key = (change: RuleChange) => (change.pending ? change.id : (change.decision?.id ?? change.id));
  const cards = new Map(observed.map((c) => [key(c), c]));
  for (const row of rows) {
    for (const change of row.updates!.changes) {
      if ((!change.decision && !change.pending && !isDue(change)) || cards.has(key(change))) continue;
      cards.set(key(change), { ...change, conditional: [], excluded: [] });
    }
  }
  const reviews: Review[] = [...cards.values()].map((change) => {
    let includesUnanswered = false;
    const arrivals = Object.fromEntries(
      readers.map((choice) => {
        const topics = readerUnion(change.previousAudience, choice);
        const affected = rows.filter((row) => {
          const relevant = row.updates!.changes.some(
            (other) => other.id === change.id || other.ruleId === change.ruleId || sameRule(other.unit, change.unit),
          );
          if (!relevant) return false;
          const match = forStay({ ...change, topics }, row.attempt?.submittedAt ? row.attempt.stay : null);
          if (match.conditional.length) includesUnanswered = true;
          return !match.excluded.length;
        });
        return [choice, affected.map((row) => row.arrival.id)];
      }),
    ) as Record<Reader, string[]>;
    return {
      ...change,
      proposal: quizProposal(change, houseQuiz),
      pageHash: hash,
      arrivals,
      includesUnanswered,
      excludedFor: Object.fromEntries(
        rows.map(({ arrival, attempt }) => [
          arrival.id,
          change.pending ? [] : forStay(change, attempt?.submittedAt ? attempt.stay : null).excluded,
        ]),
      ),
      addedInSameSave: addedInSameSave(change),
    };
  });
  return { rows, reviews, ...(pageChecks.length ? { pageChecks } : {}) };
}

/** Only suggest a reader the quiz actually names for this sentence. Never use it to release a message. */
function quizProposal(change: RuleChange, quiz?: Quiz): Reader | null {
  if (!quiz) return null;
  const question = quiz.questions.find((q) =>
    q.quotes.some((quote) => [change.unit.before, change.unit.after].includes(ruleKey(quote))),
  );
  if (!question) return null;
  if (question.everyone || question.applicability?.kind === "always") return "everybody";
  if (question.applicability?.kind === "second-car") return "second-car";
  return question.topics?.length === 1 ? (readers.find((r) => r === question.topics![0]) ?? null) : null;
}

/** Everything that changed since a page, compared once however many guests have that page in hand. */
function comparison(bodies: Map<string, string>, current: string, decisions: RuleDecision[], history: string[]) {
  const compared = new Map<string, RuleChange[]>();
  return (pageHash = "") => {
    const body = bodies.get(pageHash);
    if (body === undefined) return [];
    const changes = compared.get(pageHash) ?? ruleChanges(body, current, null, decisions, true, history);
    compared.set(pageHash, changes);
    return changes;
  };
}

type Finished = { from: string; at: string; page: string } | null;

/** What changed since the page in hand, except that a rule the last message left out counts from the page before. */
function changesInHand(
  pageHash: string | undefined,
  left: LeftOut[],
  changesSince: (page: string) => RuleChange[],
  bodies: Map<string, string>,
  current: string,
) {
  const share = (a: string, b: string) => !!a && a.split("\n").some((key) => b.split("\n").includes(key)),
    since = (page: string) => changesSince(page).map((change) => ({ change, page })),
    // This guest never had the wording that such a rule was changed from.
    follows = (rule: LeftOut, edit: Edit) =>
      (rule.place === edit.place || rule.place === edit.from) &&
      (share(rule.after, edit.before) || (!rule.after && share(rule.before, edit.after))),
    // A guest who got even one line under a heading has the old heading.
    unknown = ({ change }: { change: RuleChange }) =>
      (headingRateLines(change.unit) ?? [change.unit]).every((line) => left.some((rule) => follows(rule, line))),
    base = since(pageHash ?? "");
  const open = base.filter((one) => !unknown(one));
  const add = (one: (typeof open)[number]) => {
    if (!open.some(({ change }) => change.id === one.change.id)) open.push(one);
  };
  for (const rule of left) {
    const next = base.find(({ change }) => follows(rule, change.unit)),
      today = next && !headingRateLines(next.change.unit) ? next.change.unit.after : rule.after,
      place = movedPlace(bodies.get(pageHash ?? "") ?? "", current, rule);
    since(rule.page)
      .filter(
        ({ change }) =>
          change.unit.place === place &&
          (share(today, change.unit.after) || (!change.unit.after && share(rule.before, change.unit.before))),
      )
      .forEach(add);
  }
  return open;
}

function stillOpen(
  finished: Finished,
  inHand: MessageRecord | undefined,
  changesSince: (page: string) => RuleChange[],
  bodies: Map<string, string>,
  current: string,
) {
  const open = changesInHand(inHand?.pageHash ?? finished?.page, inHand?.leftOut ?? [], changesSince, bodies, current);
  // A message sent while they still answered a quiz made from an older page: they have read both.
  const during = inHand && finished && Date.parse(inHand.recordedAt!) < Date.parse(finished.at);
  if (during)
    changesSince(finished.page)
      .map((change) => ({ change, page: finished.page }))
      .filter((one) => !open.some(({ change }) => sameRule(change.unit, one.change.unit)))
      .forEach((one) => open.push(one));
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

/** Serialize choices on the stored page, without reading a rules address inside the transaction. */
export async function setAudience(
  this: Store,
  buildingId: string,
  pageHash: string,
  id: string,
  undo = false,
  audience: RuleDecision["audience"] = "nobody",
  revision?: string,
) {
  getBuilding(buildingId);
  if (![...readers, "metadata", "unchanged", "nobody"].includes(audience))
    throw new AppError(400, "unknown_audience", "Choose who needs to know.");
  await this.db.transaction(async (tx) => {
    const pages = (
      await tx.query<Page>(
        "SELECT hash,body,decisions,waiting FROM rule_pages WHERE building_id=$1 ORDER BY seen_at DESC,reading_order DESC FOR UPDATE",
        [buildingId],
      )
    ).rows;
    const stale = new AppError(409, "review_changed", t("updates.reload"));
    if (pages[0]?.hash !== pageHash) throw stale;
    const decisions = await audienceDecisions(tx, buildingId);
    const quizzes = (
      await tx.query<{ body: string }>(
        "SELECT definition->>'rulesText' AS body FROM quiz_versions WHERE building_id=$1",
        [buildingId],
      )
    ).rows;
    const copies = [...new Set([...pages, ...quizzes].map((p) => p.body))];
    const press = undo ? decisions.find((d) => d.id === id) : undefined;
    const today = pages[0].body;
    const history = pages.map((p) => p.body);
    const changes = copies.flatMap((body) => ruleChanges(body, today, null, decisions, true, history));
    // A price change can carry a choice whose original comparison is no longer on the page.
    const found = changes.find((c) => (press ? c.decision?.id === press.id : c.id === id));
    if (!found && press) throw stale;
    if (!found) throw new AppError(400, "unknown_change", "That rule comparison is not available.");
    if (revision !== undefined ? found.revision !== revision : !!found.decision && !undo) throw stale;
    if (undo) {
      const chosen = found.decision;
      if (!chosen || (chosen.id !== id && (id !== chosen.edit || chosen.audience !== audience))) throw stale;
      if (chosen.ruleId) {
        const result = await tx.query(
          `UPDATE building_rules SET reader_history=reader_history - 0 WHERE building_id=$1 AND id=$2 AND reader_history->0->>'id'=$3 RETURNING id`,
          [buildingId, chosen.ruleId, chosen.id],
        );
        if (!result.rows.length) throw stale;
      } else
        for (const page of pages.filter((p) => p.decisions.some((d) => d.id === chosen.id)))
          await tx.query("UPDATE rule_pages SET decisions=$3 WHERE building_id=$1 AND hash=$2", [
            buildingId,
            page.hash,
            JSON.stringify(page.decisions.filter((d) => d.id !== chosen.id)),
          ]);
      return;
    }
    const { unit, ruleId, previousAudience } = found;
    const before = new Set([unit.before]);
    // All page versions can be in guests' hands. Keep the older wording with the decision.
    for (const other of changes) if (sameRule(other.unit, unit)) before.add(other.unit.before);
    await saveDecision(
      tx,
      buildingId,
      {
        ...unit,
        before: [...before].join("\n"),
        id: randomUUID(),
        edit: id,
        ruleId,
        audience,
        readers: audience === "unchanged" || audience === "nobody" ? previousAudience : audience,
        previousAudience,
        addedInSameSave: !unit.after
          ? (found.decision?.addedInSameSave ??
            pages[0].waiting.find((item) => !item.after && item.place === unit.place && item.before === unit.before)
              ?.addedInSameSave)
          : undefined,
        at: this.now().toISOString(),
        by: null,
      },
      found.heading,
    );
  });
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { config } from "../src/config.ts";
import { topicsOf } from "../src/stay.ts";
import { sourceHash } from "../src/rules.ts";
import { changesPanel, pendingUpdates } from "../src/updates-view.ts";
import type { Arrival, DeskRow } from "../src/model.ts";
import type { RuleChange } from "../src/rule-changes.ts";
import { deskPage } from "../src/desk-view.ts";
import { h } from "../src/view-common.ts";
import { reviewPending } from "./desk-fixture.ts";

type Edit = [string, string];
type Action = {
  do: string;
  copied?: string;
  copiedOnDay?: number;
  topic?: string;
  outcome?: string;
  change?: string;
  after?: string;
  before?: string;
  openedBeforeFinishing?: boolean;
  from?: string;
};
type Guest = { trip?: Record<string, string> | null; wrong?: string[]; arrives?: number; books?: number };
type Expected = { before: string | null; after: string | null; wording: string; where: string };
type Step = {
  message?: { includes?: string[]; notIncludes?: string[] };
  deskLine?: { includes?: string[]; notIncludes?: string[] };
  deskLineAfter?: { includes?: string[]; notIncludes?: string[] };
  stateBefore?: string;
  stateAfter?: string;
  day: number;
  edits?: Edit[];
  then?: Action[];
  due: Expected[];
  dueAfter?: Expected[];
  inHandDay?: number | null;
  others?: Record<string, Action[] | { trip?: Record<string, string>; then: Action[] }>;
  notStarted?: string[];
  leftOut?: string;
  leftOutAfter?: string;
  othersDue?: Record<string, Expected[]>;
};
type PageSpec = { file?: string; from?: string; edits?: Edit[]; cutFrom?: string };
type Week = {
  day: number;
  page: string;
  due?: Record<string, { where: string; changes: Record<string, string> }>;
  then: Record<string, Action[]>;
  inHand: Record<string, string | null>;
  dueAfter?: Record<string, { where: string; changes: Record<string, string> }>;
  notStarted?: string[];
  dueRemovedRules?: { for: string[]; notFor: string[]; atLeast: string[] };
};
// Message-history cases supply an explicit reader decision before each edit is sent.
// Separate reader-decision cases cover changes still waiting for that choice.
const data = JSON.parse(readFileSync("fixtures/four-weeks.json", "utf8")) as {
  arrives: number;
  guests: Record<string, Guest>;
  pages: Record<string, Record<string, PageSpec>>;
  changes: Record<string, { before: string | null; after: string | null }>;
  weeks: Record<string, Week[]>;
  cases: { id: string; house: string; guest: Guest; steps: Step[] }[];
};
const basePages = Object.fromEntries(
  config.buildings.map((building) => [building.id, readFileSync(`rules/${building.rulesFile}`, "utf8")]),
);
function edited(original: string, edits: Edit[] = []) {
  return edits.reduce((page, [before, after]) => {
    assert.equal(page.split(before).length, 2, `fixture edit must match once: ${before}`);
    return page.replace(before, after);
  }, original);
}
function namedPages(house: string) {
  const pages: Record<string, string> = {};
  for (const [id, spec] of Object.entries(data.pages[house])) {
    let page = spec.file ? readFileSync(spec.file, "utf8") : pages[spec.from!];
    page = edited(page, spec.edits);
    if (spec.cutFrom) page = page.slice(0, page.indexOf(spec.cutFrom));
    pages[id] = page;
  }
  return pages;
}
function context(house: string, readers: Parameters<typeof reviewPending>[2] = "everybody") {
  const zero = new Date();
  zero.setUTCHours(17, 0, 0, 0);
  let day = -1,
    tick = 0,
    page = basePages[house];
  const now = () => new Date(zero.getTime() + day * 864e5 + tick);
  const store = new Store("memory://", (id) => (id === house ? page : basePages[id]), now);
  const guests = new Map<string, Arrival>(),
    profiles = new Map<string, Guest>(),
    copies = new Map<string, import("../src/store-updates.ts").MessageCopy>(),
    invitations = new Map<string, DeskRow>(),
    days = new Map<number, string>();
  const row = async (name: string) => (await store.desk(house)).find((row) => row.arrival.id === guests.get(name)!.id)!;
  const book = async (name: string, guest: Guest = {}) => {
    if (guests.has(name)) return;
    profiles.set(name, guest);
    guests.set(
      name,
      await store.createArrival({
        buildingId: house,
        guestName: name,
        arrivalDate: addDays(
          dayInZone(config.buildings.find((b) => b.id === house)!.timeZone, zero),
          guest.arrives ?? data.arrives,
        ),
      }),
    );
  };
  const setDay = async (value: number, text: string) => {
    const changed = page !== text;
    day = value;
    tick = 0;
    page = text;
    days.set(day, page);
    if (changed) await reviewPending(store, house, readers);
  };
  const actions = async (name: string, guest: Guest, actions: Action[], pages: Record<string, string> = {}) => {
    guest = profiles.get(name) ?? guest;
    for (const action of actions) {
      tick++;
      if (action.do === "book") {
        await book(name, guest);
        continue;
      }
      const arrival = guests.get(name)!;
      if (action.do === "startQuiz") {
        await store.start(arrival.token);
        continue;
      }
      if (action.do === "finishQuiz") {
        invitations.set(name, await row(name));
        let attempt = await store.start(arrival.token);
        const quiz = await store.quiz(attempt.quizId);
        if (guest.trip) attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, guest.trip);
        attempt = await store.save(
          arrival.token,
          attempt.id,
          attempt.revision,
          Object.fromEntries(
            quiz.questions.map((q) => [
              q.id,
              {
                unsure: false,
                optionIds: topicsOf(q, config.topics).some((id) => guest.wrong?.includes(id))
                  ? [q.options.find((o) => !q.correctOptionIds.includes(o.id))!.id]
                  : q.correctOptionIds,
              },
            ]),
          ),
        );
        await store.submit(arrival.token, attempt.id, attempt.revision);
        continue;
      }
      const current = await row(name),
        attempt = await store.latest(arrival.id);
      const key = `${name}:${sourceHash(page)}`;
      if (action.do === "copy") {
        copies.set(key, current.updates!.copy);
        continue;
      }
      if (action.do === "markSent" || action.do === "markInviteSent" || action.do === "close" || action.do === "undo") {
        const copied = action.copied
          ? pages[action.copied]
          : action.copiedOnDay !== undefined
            ? days.get(action.copiedOnDay)!
            : page;
        const copyKey = `${name}:${sourceHash(copied)}`;
        const opened = action.openedBeforeFinishing ? invitations.get(name) : undefined;
        const snapshot = opened?.updates!.copy ?? copies.get(copyKey) ?? current.updates!.copy;
        await store.mark(
          arrival.id,
          opened ? null : attempt?.submittedAt ? attempt.id : null,
          action.do === "close" ? action.outcome! : action.do === "undo" ? "undo" : "sent",
          "T",
          opened?.actions.revision ?? current.actions.revision,
          snapshot,
        );
        continue;
      }
      if (action.do === "oldMarkSent") {
        await store.db.query(
          `INSERT INTO desk_actions(arrival_id,context,message_sent_at) VALUES ($1,$2,$3) ON CONFLICT(arrival_id,context) DO UPDATE SET message_sent_at=$3`,
          [arrival.id, attempt?.id ?? "no-quiz", now().toISOString()],
        );
        continue;
      }
      if (action.do === "askForHelp") {
        await store.reply(arrival.token, attempt!.id, action.topic, "help");
        continue;
      }
      if (["tellNobody", "undoTellNobody", "tellEverybody", "undoTellEverybody"].includes(action.do)) {
        const expected = action.change ? data.changes[action.change] : null;
        const comparison = action.from ? await row(action.from) : current;
        const change = comparison.updates!.changes.find((change) =>
          expected
            ? matches(change, expected)
            : action.after
              ? change.after.includes(action.after)
              : action.before
                ? change.before.includes(action.before)
                : change.before && change.after,
        );
        assert(change, `could not find the semantic comparison for ${name}`);
        await store.setAudience(
          house,
          sourceHash(page),
          action.do.startsWith("undo") ? (change.decision?.id ?? change.id) : change.id,
          action.do.startsWith("undo"),
          action.do.endsWith("Everybody") ? "everybody" : "nobody",
          change.revision,
        );
        continue;
      }
      assert.fail(`unknown fixture action ${action.do}`);
    }
  };
  return { store, guests, row, book, actions, setDay, days, now };
}
function matches(actual: RuleChange, expected: { before: string | null; after: string | null }) {
  return (
    (expected.before === null ? !actual.before : actual.before.includes(expected.before)) &&
    (expected.after === null ? !actual.after : actual.after.includes(expected.after))
  );
}
function expectChanges(row: DeskRow, expected: Expected[], now: Date) {
  const actual = pendingUpdates(row);
  assert.equal(actual.length, expected.length, `${row.arrival.guestName}: ${JSON.stringify(actual)}`);
  for (const want of expected) {
    const found = actual.find((change) => matches(change, want));
    assert(found, `${row.arrival.guestName} missing ${JSON.stringify(want)}`);
    assert.equal(found.conditional.length > 0, want.wording === "if");
    if (want.where === "link") assert(!row.attempt?.submittedAt);
    assert.equal(
      row.arrival.arrivalDate < dayInZone(config.buildings.find((b) => b.id === row.arrival.buildingId)!.timeZone, now),
      want.where === "past",
    );
  }
}
function words(actual: string, expected: { includes?: string[]; notIncludes?: string[] } | undefined, html = false) {
  for (const text of expected?.includes ?? [])
    assert(actual.includes(html ? h(text) : text), `missing ${text}: ${actual}`);
  for (const text of expected?.notIncludes ?? [])
    assert(!actual.includes(html ? h(text) : text), `unexpected ${text}: ${actual}`);
}
function ownLine(row: DeskRow, now: Date) {
  const page = deskPage(row.arrival.buildingId, [row], "http://127.0.0.1:0", now);
  return page.slice(page.indexOf(`id="arrival-${row.arrival.id}"`));
}
for (const scenario of data.cases)
  test(`independent case: ${scenario.id}`, async () => {
    // These are authored choices for each named fixture, not the application's guesses.
    const parking = new Set([
      "height-2-and-20",
      "height-no-car",
      "removed",
      "arranged-under-the-old-limit",
      "arranged-again-before-telling",
      "arranged-again-then-undo",
      "arranged-and-the-limit-comes-back",
      "tell-everybody",
      "tell-everybody-then-the-rule-changes-again",
      "tell-everybody-edited-before-it-was-sent",
      "tell-everybody-undone",
      "tell-everybody-for-who-skipped",
      "tell-everybody-beside-another-edit",
      "tell-nobody-beside-another-edit",
    ]);
    const ctx = context(
      scenario.house,
      scenario.id === "moved"
        ? "unchanged"
        : scenario.id === "permit-under-two-headings"
          ? (review) => (review.heading === "Pets" ? "pets" : "parking")
          : parking.has(scenario.id)
            ? "parking"
            : scenario.id === "arranged-other-rule"
              ? "pets"
              : "everybody",
    );
    // This case starts with the permit already on the page, before anyone takes a quiz.
    const initial =
      scenario.id === "permit-under-two-headings" ? edited(basePages[scenario.house], scenario.steps[0].edits) : null;
    await ctx.store.init({
      loadCheckedQuizzes: async () =>
        checkedRecordings((id) => basePages[id]).map((quiz) =>
          initial && quiz.buildingId === scenario.house
            ? { ...quiz, rulesText: initial, rulesHash: sourceHash(initial) }
            : quiz,
        ),
    });
    try {
      await ctx.book("guest", scenario.guest);
      for (const step of scenario.steps) {
        await ctx.setDay(step.day, edited(basePages[scenario.house], step.edits));
        for (const [name, spec] of Object.entries(step.others ?? {})) {
          const guest = Array.isArray(spec) ? {} : { trip: spec.trip };
          await ctx.book(name, guest);
          await ctx.actions(
            name,
            guest,
            Array.isArray(spec)
              ? spec
              : spec.then.filter((action) => ["book", "startQuiz", "finishQuiz"].includes(action.do)),
          );
        }
        expectChanges(await ctx.row("guest"), step.due, ctx.now());
        const before = await ctx.row("guest");
        if (step.leftOut) {
          const desk = await ctx.store.deskWithReviews(scenario.house);
          const panel = changesPanel(
            scenario.house,
            desk.rows,
            ctx.now(),
            {
              guest: "",
              did: "",
            },
            desk.reviews,
          );
          assert(panel.html.includes(h(step.leftOut)) && panel.html.includes("guest"), panel.html);
        }
        for (const [name, expected] of Object.entries(step.othersDue ?? {}))
          expectChanges(await ctx.row(name), expected, ctx.now());
        words(before.message, step.message);
        words(ownLine(before, ctx.now()), step.deskLine, true);
        if (step.stateBefore) assert.equal(before.state, step.stateBefore);
        await ctx.actions("guest", scenario.guest, step.then ?? []);
        for (const [name, spec] of Object.entries(step.others ?? {}))
          if (!Array.isArray(spec))
            await ctx.actions(
              name,
              {},
              spec.then.filter((action) => !["book", "startQuiz", "finishQuiz"].includes(action.do)),
            );
        const after = await ctx.row("guest");
        if (step.leftOutAfter) {
          const desk = await ctx.store.deskWithReviews(scenario.house);
          assert(
            changesPanel(
              scenario.house,
              desk.rows,
              ctx.now(),
              {
                guest: "",
                did: "",
              },
              desk.reviews,
            ).html.includes(h(step.leftOutAfter)),
          );
        }
        words(ownLine(after, ctx.now()), step.deskLineAfter, true);
        if (step.stateAfter) assert.equal(after.state, step.stateAfter);
        if (step.dueAfter) expectChanges(await ctx.row("guest"), step.dueAfter, ctx.now());
        if (step.inHandDay !== undefined)
          assert.equal(
            (await ctx.row("guest")).updates!.baselineHash,
            step.inHandDay === null ? null : sourceHash(ctx.days.get(step.inHandDay)!),
          );
        if (step.notStarted) {
          const desk = await ctx.store.deskWithReviews(scenario.house);
          const page = deskPage(
            scenario.house,
            desk.rows,
            "",
            ctx.now(),
            {
              guest: "",
              did: "",
            },
            desk.reviews,
          );
          for (const name of step.notStarted) assert(page.includes(name));
        }
      }
    } finally {
      await ctx.store.close();
    }
  });
for (const house of Object.keys(data.weeks))
  test(`independent four-week journey: ${house}`, async () => {
    const ctx = context(house),
      pages = namedPages(house);
    await ctx.store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => basePages[id]) });
    try {
      for (const [name, guest] of Object.entries(data.guests))
        if (guest.books === undefined) await ctx.book(name, guest);
      const check = async (expected: Week["due"]) => {
        for (const [name, arrival] of ctx.guests) {
          const want = expected?.[name];
          expectChanges(
            (await ctx.store.desk(house)).find((r) => r.arrival.id === arrival.id)!,
            want
              ? Object.entries(want.changes).map(([id, wording]) => ({
                  ...data.changes[id],
                  wording,
                  where: want.where,
                }))
              : [],
            ctx.now(),
          );
        }
      };
      for (const step of data.weeks[house]) {
        await ctx.setDay(step.day, pages[step.page]);
        if (step.due) await check(step.due);
        if (step.dueRemovedRules)
          for (const name of step.dueRemovedRules.for) {
            const changes = pendingUpdates(await ctx.row(name));
            for (const text of step.dueRemovedRules.atLeast)
              assert(
                changes.some((change) => !change.unit.after && (change.removed ?? change.before).includes(text)),
                `${name}: ${text}: ${JSON.stringify(changes.map(({ before, after, removed, unit }) => ({ before, after, removed, unit })))}`,
              );
          }
        for (const [name, actions] of Object.entries(step.then)) {
          if (name === "house") {
            const affected = (await ctx.store.desk(house)).find((r) =>
              r.updates?.changes.some((change) => matches(change, data.changes[actions[0].change!])),
            )!;
            await ctx.actions(affected.arrival.guestName, data.guests[affected.arrival.guestName], actions, pages);
          } else await ctx.actions(name, data.guests[name], actions, pages);
        }
        if (step.dueAfter) await check(step.dueAfter);
        for (const [name, page] of Object.entries(step.inHand))
          if (ctx.guests.has(name))
            assert.equal(
              (await ctx.row(name)).updates!.baselineHash,
              page ? sourceHash(pages[page]) : null,
              `${name}, day ${step.day}`,
            );
      }
    } finally {
      await ctx.store.close();
    }
  });

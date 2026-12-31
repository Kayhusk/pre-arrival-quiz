import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { config, getBuilding } from "../src/config.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { RuleSource } from "../src/rule-source.ts";
import { sourceHash } from "../src/rules.ts";
import { isDue, type RuleChange } from "../src/rule-changes.ts";
import { changeAudience } from "../src/updates-view.ts";
import type { Arrival, DeskRow } from "../src/model.ts";

// Guests over several weeks: what they were told, what they were left out of, and what the desk can still do about it.
// The expected answers were written by hand, from the guest's side: somebody has a rule only if a message or their quiz carried it.

const originals = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));
const harbor = "harbor-lofts",
  pine = "pine-court";
type Trip = Partial<Record<"parking" | "pets" | "visitors" | "check-in", string>>;
type Edit = [old: string, now: string];

const checkOutAt10: Edit = ["Check-out is at **11:00 AM**", "Check-out is at **10:00 AM**"],
  checkOutAt9: Edit = ["Check-out is at **10:00 AM**", "Check-out is at **9:00 AM**"],
  quietFrom9: Edit = ["Quiet hours are **10:00 PM", "Quiet hours are **9:00 PM"],
  price = (from: number, to: number): Edit => [`**$${from} per night**`, `**$${to} per night**`],
  under = (heading: string, line: string): Edit => [`## ${heading}\n`, `## ${heading}\n- ${line}\n`];
// The clerk decides who should hear these additions, even under Parking.
const gate = (code: number) => `The garage gate code is now ${code}.`,
  drill = "During a fire drill, meet in the parking lot.";

/** A building with its rules page and its desk. Every step takes a little time, as the order of messages counts. */
async function building(house = harbor, days = 0) {
  let page = originals[house],
    readable = true,
    offset = days,
    last = 0;
  const now = () => new Date((last = Math.max(last + 1, Date.now() + offset * 864e5)));
  const read = (id: string) => {
    if (id !== house) return originals[id];
    if (!readable) throw new Error("The page can't be read.");
    return page;
  };
  let store = new Store("memory://", read, now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });

  /** Two clerks can stand at the same desk: a row is what one of them has open. */
  const open = async (arrival: Arrival): Promise<DeskRow> =>
    (await store.desk(house)).find((row) => row.arrival.id === arrival.id)!;
  const cards = async () => {
    const rows = await store.desk(house),
      all = rows.flatMap((row) => [...(row.updates!.observed ?? []), ...row.updates!.changes]);
    return { rows, all: [...new Map(all.map((change) => [change.id, change])).values()] };
  };
  const about = (words: string) => (change: RuleChange) => `${change.before} ${change.after}`.includes(words);

  const guest = async (guestName: string) => {
    const arrival = await store.createArrival({
      buildingId: house,
      guestName,
      arrivalDate: addDays(dayInZone(getBuilding(house).timeZone, now()), 12),
    });
    let attempt: Awaited<ReturnType<Store["start"]>>;
    const own = async (words: string) => (await open(arrival)).updates!.changes.filter(about(words));
    return {
      arrival,
      open: () => open(arrival),
      startsQuiz: async () => void (attempt = await store.start(arrival.token)),
      finishesQuiz: async (trip: Trip = {}) => {
        attempt ??= await store.start(arrival.token);
        const said = { parking: "no", pets: "no", visitors: "no", "check-in": "no", ...trip };
        attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, said);
        const { questions } = await store.quiz(attempt.quizId),
          answers = questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }]);
        attempt = await store.save(arrival.token, attempt.id, attempt.revision, Object.fromEntries(answers));
        await store.submit(arrival.token, attempt.id, attempt.revision);
      },
      /** "Mark as sent" on the draft that a clerk has open: today's, unless an older one is given. */
      isSent: async (draft?: DeskRow) => {
        const row = await open(arrival),
          shown = draft ?? row,
          attemptId = shown.attempt?.submittedAt ? shown.attempt.id : null;
        await store.mark(arrival.id, attemptId, "sent", "", shown.actions.revision, shown.updates!.copy);
      },
      undoSend: async () => {
        const { attempt: latest, actions } = await open(arrival);
        await store.mark(arrival.id, latest?.submittedAt ? latest.id : null, "undo", "", actions.revision);
      },
      /** What waits for this guest about a rule, as [before, now]. */
      due: async (words: string) => (await own(words)).filter(isDue).map(({ before, after }) => [before, after]),
      message: async () => (await open(arrival)).message,
      /** Left out of a rule: nothing is due, and no card may claim that they have it. */
      isLeftOut: async (words: string) => {
        const some = await own(words);
        assert(some.length > 0 && !some.some(isDue), `${guestName} should stand as left out of "${words}"`);
        const { rows, all } = await cards(),
          row = rows.filter((one) => one.arrival.id === arrival.id);
        for (const change of all.filter((one) => some.some(({ id }) => id === one.id)))
          assert.doesNotMatch(
            changeAudience(change, row).leftOut[0].reasons.join(),
            /Already informed|Already in the rules they got last/,
          );
      },
      /** They have today's words: nothing is due, and they aren't listed as left out. */
      hasIt: async (words: string) => assert.deepEqual(await own(words), [], `${guestName} has "${words}"`),
    };
  };
  const press = async (words: string, audience: "everybody" | "nobody" | "parking", undo = false) => {
    const found = (await cards()).all.filter(about(words)).filter((change) => !undo || change.decision);
    assert(found.length, `The desk should have a card about "${words}"`);
    const id = undo ? found[0].decision!.id : found[0].id;
    await store.setAudience(house, sourceHash(page), id, undo, audience);
  };
  return {
    guest,
    changes: (...edits: Edit[]) => {
      for (const [old, now] of edits) {
        assert.equal(page.split(old).length, 2, `Once on the page: ${old}`);
        page = page.replace(old, () => now);
      }
    },
    nextWeek: () => void (offset += 7),
    tomorrow: () => void (offset += 1),
    tellDrivers: (words: string) => press(words, "parking"),
    tellEverybody: (words: string) => press(words, "everybody"),
    tellNobody: (words: string) => press(words, "nobody"),
    undoEverybody: (words: string) => press(words, "everybody", true),
    undoNobody: (words: string) => press(words, "nobody", true),
    pageCanBeRead: (yes: boolean) => void (readable = yes),
    restarts: () => void (store = new Store(store.db, read, now)),
    store: () => store,
    page: () => page,
    closes: () => store.close(),
  };
}

const times = (text: string, words: string) => text.split(words).length - 1;

/** Ana finished her quiz without a car and has her first message. */
async function anaWithoutACar() {
  const house = await building(),
    ana = await house.guest("Ana");
  await ana.finishesQuiz();
  await ana.isSent();
  return { house, ana };
}
async function danaWithACar() {
  const house = await building(),
    dana = await house.guest("Dana");
  await dana.finishesQuiz({ parking: "yes" });
  await dana.isSent();
  return { house, dana };
}

test("left out of a rule, two other messages later: Tell everybody still reaches her, once", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  assert.doesNotMatch(await ana.message(), /4417/);
  await ana.isSent();
  await ana.isLeftOut("gate code");
  house.tomorrow();
  house.changes(quietFrom9);
  await ana.isSent();
  await ana.isLeftOut("gate code");
  await house.tellEverybody("gate code");
  assert.deepEqual(await ana.due("gate code"), [["", gate(4417)]]);
  const message = await ana.message();
  assert.equal(times(message, "4417"), 1, message);
  assert.doesNotMatch(message, /Check-out is at|Quiet hours are/, "She has those already.");
  await ana.isSent();
  await ana.hasIt("gate code");
  await house.closes();
});

test("the rule she was left out of changes before anybody presses: she reads today's words, and no Before she never had", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  await ana.isSent();
  house.tomorrow();
  house.changes(["4417", "5520"]);
  await ana.isLeftOut("gate code");
  await house.tellEverybody("5520");
  assert.deepEqual(await ana.due("gate code"), [["", gate(5520)]]);
  const message = await ana.message();
  assert(!message.includes("4417"), message);
  assert.equal(times(message, "5520"), 1, message);
  await house.closes();
});

test("left out at $25, then it's $30: her Before is the $18 of her quiz", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(price(18, 25), checkOutAt10);
  await ana.isSent();
  house.nextWeek();
  house.changes(price(25, 30), checkOutAt9);
  await ana.isSent();
  await ana.isLeftOut("per night");
  await house.tellEverybody("$30 per night");
  const due = await ana.due("per night");
  assert.equal(due.length, 1);
  assert.match(due[0][0], /\$18 per night/);
  assert.match(due[0][1], /\$30 per night/);
  assert(!(await ana.message()).includes("$25"));
  await ana.isSent();
  await ana.hasIt("per night");
  await house.closes();
});

test("left out at $25, then back to $18: she has today's words, and Tell everybody has nothing for her", async () => {
  const { house, ana } = await anaWithoutACar(),
    dana = await house.guest("Dana");
  await dana.finishesQuiz({ parking: "yes" });
  await dana.isSent();
  house.changes(price(18, 25), checkOutAt10);
  await ana.isSent();
  await dana.isSent();
  house.nextWeek();
  house.changes(price(25, 18));
  await ana.hasIt("per night");
  await house.tellEverybody("per night");
  await ana.hasIt("per night");
  const due = await dana.due("per night");
  assert.equal(due.length, 1, "Dana was told $25.");
  assert.match(due[0][0], /\$25 per night/);
  assert.match(due[0][1], /\$18 per night/);
  await house.closes();
});

test("a rule comes, she is left out, and it goes again: nobody tells her that something was removed", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  await ana.isSent();
  house.tomorrow();
  house.changes([`- ${gate(4417)}\n`, ""]);
  await ana.hasIt("gate code");
  assert(!(await ana.message()).includes("4417"));
  await house.closes();
});

test("Tell nobody on a price, another message goes out, Tell nobody is undone: the driver still has to hear of it", async () => {
  const { house, dana } = await danaWithACar();
  house.changes(price(18, 25), checkOutAt10);
  await house.tellNobody("$25 per night");
  assert(!(await dana.message()).includes("$25"));
  await dana.isSent();
  assert.deepEqual(await dana.due("per night"), []);
  house.tomorrow();
  await house.undoNobody("$25 per night");
  const due = await dana.due("per night");
  assert.equal(due.length, 1);
  assert.match(due[0][0], /\$18 per night/);
  assert.match(due[0][1], /\$25 per night/);
  await house.closes();
});

test("Undo of a send brings back what was known before it, twice in a row", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  await ana.isSent();
  house.tomorrow();
  house.changes(quietFrom9);
  await ana.isSent();
  await ana.hasIt("Quiet hours");
  await ana.undoSend();
  assert.equal((await ana.due("Quiet hours")).length, 1);
  await ana.hasIt("Check-out is at");
  await ana.isLeftOut("gate code");
  await ana.undoSend();
  assert.equal((await ana.due("Check-out is at")).length, 1);
  await ana.isLeftOut("gate code");
  await house.tellEverybody("gate code");
  assert.deepEqual(await ana.due("gate code"), [["", gate(4417)]]);
  await house.closes();
});

test("Tell everybody, sent, and that send is undone: the rule is due again", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)));
  await house.tellEverybody("gate code");
  await ana.isSent();
  await ana.hasIt("gate code");
  await ana.undoSend();
  assert.deepEqual(await ana.due("gate code"), [["", gate(4417)]]);
  await house.closes();
});

test("Tell everybody, sent, and the press is undone: she has the rule, and a second press doesn't repeat it", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  await house.tellEverybody("gate code");
  await ana.isSent();
  await house.undoEverybody("gate code");
  await ana.hasIt("gate code");
  await house.tellEverybody("gate code");
  await ana.hasIt("gate code");
  await house.closes();
});

test("one clerk marks an open draft as sent after another pressed Tell everybody: the draft counts as it was", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  const draft = await ana.open();
  assert.doesNotMatch(draft.message, /4417/);
  await house.tellEverybody("gate code");
  await ana.isSent(draft);
  await ana.hasIt("Check-out is at");
  assert.deepEqual(await ana.due("gate code"), [["", gate(4417)]]);
  await house.closes();
});

test("one clerk marks an open draft as sent after another pressed Tell nobody: the driver has read the price", async () => {
  const { house, dana } = await danaWithACar();
  house.changes(price(18, 25));
  const draft = await dana.open();
  assert.match(draft.message, /\$25/);
  await house.tellNobody("$25 per night");
  await dana.isSent(draft);
  house.nextWeek();
  house.changes(price(25, 18));
  const due = await dana.due("per night");
  assert.equal(due.length, 1, "We wrote $25, so she needs the correction.");
  assert.match(due[0][0], /\$25 per night/);
  assert.match(due[0][1], /\$18 per night/);
  await house.closes();
});

test("Monday's draft is marked as sent on Tuesday, after another edit: only what it carried counts", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)), checkOutAt10);
  const monday = await ana.open();
  house.tomorrow();
  house.changes(checkOutAt9);
  await ana.isSent(monday);
  const due = await ana.due("Check-out is at");
  assert.equal(due.length, 1);
  assert.match(due[0][0], /10:00 AM/);
  assert.match(due[0][1], /9:00 AM/);
  await ana.isLeftOut("gate code");
  await house.tellEverybody("gate code");
  assert.deepEqual(await ana.due("gate code"), [["", gate(4417)]]);
  await house.closes();
});

test("told by Tell everybody, then the rule changes twice: Before is what she read last, once", async () => {
  const { house, ana } = await anaWithoutACar();
  house.changes(under("Parking", gate(4417)));
  await house.tellEverybody("gate code");
  await ana.isSent();
  house.nextWeek();
  house.changes(["4417", "5520"]);
  assert.deepEqual(await ana.due("gate code"), [], "A code change needs the clerk's decision");
  await house.tellEverybody("5520");
  assert.deepEqual(await ana.due("gate code"), [[gate(4417), gate(5520)]]);
  await ana.isSent();
  house.nextWeek();
  house.changes(["5520", "6631"]);
  await house.tellEverybody("6631");
  assert.deepEqual(await ana.due("gate code"), [[gate(5520), gate(6631)]]);
  assert.equal(times(await ana.message(), "6631"), 1);
  await house.closes();
});

test("one press of Tell everybody, two guests with different copies: each reads their own Before", async () => {
  const { house, ana } = await anaWithoutACar(),
    dana = await house.guest("Dana");
  await dana.finishesQuiz({ parking: "yes" });
  await dana.isSent();
  house.changes(price(18, 25), checkOutAt10);
  await ana.isSent();
  await dana.isSent();
  house.nextWeek();
  house.changes(price(25, 30));
  await house.tellEverybody("$30 per night");
  const [[anaBefore, anaNow]] = await ana.due("per night"),
    [[danaBefore, danaNow]] = await dana.due("per night");
  assert.match(anaBefore, /\$18 per night/);
  assert.match(danaBefore, /\$25 per night/);
  assert.equal(anaNow, danaNow);
  await house.closes();
});

test("a move to another section reaches both readers once, with the right history for each", async () => {
  const { house, ana } = await anaWithoutACar(),
    sam = await house.guest("Sam");
  await sam.finishesQuiz({ parking: "yes" });
  await sam.isSent();
  house.changes(under("Parking", drill), checkOutAt10);
  await house.tellDrivers("fire drill");
  assert.doesNotMatch(await ana.message(), /fire drill/);
  assert.match(await sam.message(), /fire drill/);
  await ana.isSent();
  await sam.isSent();
  house.tomorrow();
  house.changes([`- ${drill}\n`, ""], under("Emergencies", drill));
  await house.tellEverybody("fire drill");
  assert.deepEqual(await ana.due("fire drill"), [["", drill]]);
  const notice = await ana.message();
  assert.match(notice, /House rules\nThere's a new rule\. During a fire drill/);
  assert.match(notice, /From the section "Emergencies"/);
  assert.equal(times(notice, drill), 1);
  assert.deepEqual(await sam.due("fire drill"), [[`Parking:\n${drill}`, `Emergencies:\n${drill}`]]);
  await sam.isSent();
  await sam.hasIt("fire drill");
  await house.closes();
});

test("the first message leaves things out exactly like a later one", async () => {
  const house = await building(),
    finn = await house.guest("Finn");
  await finn.finishesQuiz();
  const entrance = "Please enter through the garage, the lobby is closed.";
  house.changes(quietFrom9, under("Parking", entrance));
  const first = await finn.message();
  assert.match(first, /9:00 PM/);
  assert.doesNotMatch(first, /lobby is closed/);
  await finn.isSent();
  await finn.isLeftOut("lobby is closed");
  await house.tellEverybody("lobby is closed");
  assert.deepEqual(await finn.due("lobby is closed"), [["", entrance]]);
  assert.equal(times(await finn.message(), "lobby is closed"), 1);
  await finn.isSent();
  await finn.hasIt("lobby is closed");
  await house.closes();
});

test("a dog's price goes up and comes home: a correction for Cleo, nothing for Ben", async () => {
  const house = await building(pine),
    cleo = await house.guest("Cleo"),
    ben = await house.guest("Ben");
  await cleo.finishesQuiz({ pets: "yes" });
  await ben.finishesQuiz();
  await cleo.isSent();
  await ben.isSent();
  house.changes(
    ["**$30 per stay**", "**$40 per stay**"],
    ["Check-out is at **10:00 AM**", "Check-out is at **9:00 AM**"],
  );
  assert.match(await cleo.message(), /\$40 per stay/);
  assert.doesNotMatch(await ben.message(), /per stay/);
  await cleo.isSent();
  await ben.isSent();
  await ben.isLeftOut("per stay");
  house.nextWeek();
  house.changes(["**$40 per stay**", "**$30 per stay**"]);
  await ben.hasIt("per stay");
  await house.tellEverybody("per stay");
  await ben.hasIt("per stay");
  const due = await cleo.due("per stay");
  assert.equal(due.length, 1);
  assert.match(due[0][0], /\$40 per stay/);
  assert.match(due[0][1], /\$30 per stay/);
  await house.closes();
});

test("with only the link he reads a parking rule, then he finishes his quiz without a car: he isn't told twice", async () => {
  const house = await building(),
    gus = await house.guest("Gus");
  await gus.isSent();
  await gus.startsQuiz();
  house.changes(price(18, 25));
  assert.match(await gus.message(), /If you come by car[^]*\$25 per night/);
  await gus.isSent();
  await gus.finishesQuiz();
  assert.deepEqual(await gus.due("per night"), []);
  await house.closes();
});

test("told $25 while her $18 quiz was open: both count, and the correction settles it", async () => {
  const house = await building(),
    ivy = await house.guest("Ivy");
  await ivy.isSent();
  await ivy.startsQuiz();
  house.changes(price(18, 25));
  await ivy.isSent();
  await ivy.finishesQuiz({ parking: "yes" });
  const first = await ivy.due("per night");
  assert.equal(first.length, 1, "Her quiz has just said $18.");
  assert.match(first[0][1], /\$25 per night/);
  house.nextWeek();
  house.changes(price(25, 18));
  const back = await ivy.due("per night");
  assert.equal(back.length, 1, "Our last message said $25.");
  assert.match(back[0][0], /\$25 per night/);
  assert.match(back[0][1], /\$18 per night/);
  await ivy.isSent();
  await ivy.hasIt("per night");
  house.nextWeek();
  house.changes(price(18, 25));
  const again = await ivy.due("per night");
  assert.equal(again.length, 1);
  assert.match(again[0][0], /\$18 per night/);
  await house.closes();
});

test("the app restarts while the rules page can't be read: no draft with the quiz's old price, and this morning's draft stays", async () => {
  const { house, dana } = await danaWithACar(),
    ana = await house.guest("Ana");
  await ana.finishesQuiz();
  await ana.isSent();
  house.changes(price(18, 25), checkOutAt10);
  await dana.isSent();
  assert.equal((await ana.due("Check-out is at")).length, 1);
  house.pageCanBeRead(false);
  house.restarts();
  assert.deepEqual(await dana.due("per night"), []);
  const waiting = await ana.due("Check-out is at");
  assert.equal(waiting.length, 1);
  assert.match(waiting[0][1], /10:00 AM/);
  house.pageCanBeRead(true);
  assert.deepEqual(await dana.due("per night"), []);
  assert.equal((await ana.due("Check-out is at")).length, 1);
  await house.closes();
});

test("the page moves to a new address that can't be read yet: no draft with the quiz's old price, also after a second look", async () => {
  const { house, dana } = await danaWithACar(),
    settings = getBuilding(harbor),
    address = settings.rulesUrl;
  let answers = true;
  const fetcher = async () => {
    if (!answers) throw new Error("No answer.");
    return new Response(house.page(), { headers: { "content-type": "text/markdown" } });
  };
  const store = house.store(),
    source = new RuleSource(store.db, "http://127.0.0.1:8813", { fetcher, now: store.now });
  store.rulesReader = (id) => source.refresh(id);
  try {
    settings.rulesUrl = "https://rules.example/old.md";
    house.changes(price(18, 25));
    assert.match(await dana.message(), /\$25 per night/);
    await dana.isSent();
    settings.rulesUrl = "https://rules.example/new.md";
    answers = false;
    house.tomorrow();
    assert.deepEqual(await dana.due("per night"), []);
    assert.deepEqual(await dana.due("per night"), []);
    house.tomorrow();
    answers = true;
    assert.deepEqual(await dana.due("per night"), []);
  } finally {
    settings.rulesUrl = address;
    await house.closes();
  }
});

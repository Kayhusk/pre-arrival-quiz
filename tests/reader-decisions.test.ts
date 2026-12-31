// Reader decisions and guest messages, specified before the implementation.
// A pending rule waits for an explicit reader choice before its update is due.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { config } from "../src/config.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { topicsOf } from "../src/stay.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { isDue } from "../src/rule-changes.ts";
import { deskPage } from "../src/desk-view.ts";

const pages = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));
const HARBOR = "harbor-lofts",
  PINE = "pine-court";
const BAN = "Pets are not allowed, except registered service animals with documentation sent before arrival.";

type Trip = { parking?: string; pets?: string; visitors?: string; wrong?: string[]; link?: boolean };

/** One building, its page in our hands, and guests who have or haven't had a message. */
async function world(building: string, run: (w: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const w = await open(building);
  try {
    await run(w);
  } finally {
    await w.store.close();
  }
}

async function open(building: string) {
  let page = pages[building],
    tick = 0;
  const zero = Date.now(),
    now = () => new Date(zero + tick++);
  const store = new Store("memory://", (id) => (id === building ? page : pages[id]), now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => pages[id]) });
  const guests = new Map<string, { id: string; attempt: string | null }>();

  /** A guest arriving tomorrow. Unless link, they finish the quiz with these trip answers. */
  async function add(name: string, trip: Trip = {}) {
    const arrival = await store.createArrival({
      buildingId: building,
      guestName: name,
      arrivalDate: addDays(dayInZone("America/Bogota", now()), 1),
    });
    if (trip.link) return void guests.set(name, { id: arrival.id, attempt: null });
    let attempt = await store.start(arrival.token);
    attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, {
      parking: trip.parking ?? "no",
      pets: trip.pets ?? "no",
      visitors: trip.visitors ?? "no",
      "check-in": "no",
    });
    const quiz = await store.quiz(attempt.quizId);
    attempt = await store.save(
      arrival.token,
      attempt.id,
      attempt.revision,
      Object.fromEntries(
        quiz.questions.map((q) => [
          q.id,
          {
            optionIds: topicsOf(q, config.topics).some((id) => trip.wrong?.includes(id))
              ? [q.options.find((o) => !q.correctOptionIds.includes(o.id))!.id]
              : q.correctOptionIds,
            unsure: false,
          },
        ]),
      ),
    );
    await store.submit(arrival.token, attempt.id, attempt.revision);
    guests.set(name, { id: arrival.id, attempt: attempt.id });
  }
  const row = async (name: string) => (await store.desk(building)).find((r) => r.arrival.id === guests.get(name)!.id)!;
  /** The clerk copies what the desk shows and marks it as sent. */
  async function send(name: string) {
    const current = await row(name);
    await store.mark(
      current.arrival.id,
      guests.get(name)!.attempt,
      "sent",
      "",
      current.actions.revision,
      current.updates!.copy,
    );
  }
  /** The update this guest is due, or "" when they are due nothing. */
  async function draft(name: string) {
    const current = await row(name);
    return current.updates!.changes.some(isDue) ? current.message : "";
  }
  /** Every change the desk is being asked about, once each. */
  async function waiting() {
    const rows = await store.desk(building);
    const all = rows.flatMap((r) => [...(r.updates!.observed ?? []), ...r.updates!.changes]);
    return [...new Map(all.filter((c: any) => c.pending).map((c) => [c.id, c])).values()];
  }
  /** The desk answers the one waiting question whose old or new words match. */
  async function answer(words: RegExp, readers: string) {
    const change = (await waiting()).find((c) => words.test(`${c.before}\n${c.after}`));
    assert(change, `the desk is not asked about ${words}`);
    await press(change, readers);
  }
  async function press(change: any, readers: string) {
    const rows = await store.desk(building);
    await (store.setAudience as any).call(
      store,
      building,
      rows[0].updates!.pageHash,
      change.id,
      false,
      readers,
      change.revision,
    );
  }
  /** Every waiting question gets the same answer. */
  async function answerAll(readers: string) {
    for (let n = 0; n < 9 && (await waiting()).length; n++) await press((await waiting())[0], readers);
  }
  /** What Sam's own card says the rule is: the quoted rules inside that card, nothing else on the desk. */
  async function card(name: string) {
    const current = await row(name),
      html = deskPage(building, [current], "", now()),
      from = html.indexOf(`id="arrival-${current.arrival.id}"`);
    assert(from >= 0, "no card for this guest");
    const next = html.indexOf('<li class="arrival', from),
      own = html.slice(from, next < 0 ? html.indexOf("</section>", from) : next);
    return [...own.matchAll(/<blockquote class="says">([\s\S]*?)<\/blockquote>/g)]
      .map((m) => m[1].replace(/<[^>]*>/g, ""))
      .join("\n");
  }
  function edit(find: string, replace: string) {
    assert(page.includes(find), `not on the page: ${find}`);
    page = page.replace(find, replace);
  }
  return { store, add, row, send, draft, waiting, answer, answerAll, card, edit, now, press };
}

/** A new bullet under Harbor's Parking. */
const underParking = (sentence: string) => ["free on Sundays.", `free on Sundays.\n- ${sentence}`] as const;

test("a word added to their pet line never reaches a guest without an animal", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.add("Rex", { pets: "yes" });
    await w.send("Mia");
    await w.send("Rex");
    w.edit("sent before arrival.", "sent three days before arrival.");
    assert.equal(await w.draft("Mia"), "", "before anybody answers");
    if ((await w.waiting()).length) await w.answer(/three days/, "pets");
    assert.equal(await w.draft("Mia"), "");
    assert.match(await w.draft("Rex"), /three days before arrival/);
  }));

test("the ban replaced by a fee is one question, and nobody reads that the ban went and not what came", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.add("Rex", { pets: "yes" });
    await w.send("Mia");
    await w.send("Rex");
    w.edit(BAN, "Pets are allowed for $30 per night.");
    assert.equal((await w.waiting()).length, 1, "one change, one card");
    await w.answer(/\$30 per night/, "pets");
    assert.equal(await w.draft("Mia"), "");
    const rex = await w.draft("Rex");
    assert.match(rex, /\$30 per night/);
    assert.doesNotMatch(rex, /This line was removed here/);
  }));

// The same, in words that share nothing with the ban. Whichever card is answered first, "gone" never goes out alone.
for (const wording of [
  "Dogs stay for $30 a night.",
  "Your cat or dog is welcome at $30 nightly.",
  "Bring your dog: we charge $30 each evening.",
])
  for (const first of ["first", "last"])
    test(`the fee never stays behind, ${first} card first: ${wording}`, () =>
      world(HARBOR, async (w) => {
        await w.add("Mia");
        await w.add("Rex", { pets: "yes" });
        await w.send("Mia");
        await w.send("Rex");
        w.edit(BAN, wording);
        assert((await w.waiting()).length, "the desk is asked");
        for (let n = 0; n < 4 && (await w.waiting()).length; n++) {
          const cards = await w.waiting();
          await w.press(first === "first" ? cards[0] : cards.at(-1), "pets");
          const rex = await w.draft("Rex");
          if (rex) assert.match(rex, /\$30/, "offered without the fee");
        }
        assert.match(await w.draft("Rex"), /\$30/);
        assert.equal(await w.draft("Mia"), "");
      }));

for (const sentence of ["The front door is closed this week.", "The water is off on Tuesday."])
  test(`a rule for everybody under Parking reaches the guest without a car: ${sentence}`, () =>
    world(HARBOR, async (w) => {
      await w.add("Mia");
      await w.send("Mia");
      w.edit(...underParking(sentence));
      assert.equal((await w.waiting()).length, 1, "the desk is asked");
      await w.answer(/closed this week|water is off/, "everybody");
      const mia = await w.draft("Mia");
      assert(mia.includes(sentence), mia);
      assert.doesNotMatch(mia, /If you come by car/);
    }));

test("a car rule under the pets heading reaches drivers only, once the desk says who", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.add("Sam", { parking: "yes" });
    await w.send("Mia");
    await w.send("Sam");
    w.edit(BAN, `${BAN}\n- Cars must not stop in front of the entrance.`);
    await w.answer(/in front of the entrance/, "parking");
    assert.equal(await w.draft("Mia"), "");
    assert.match(await w.draft("Sam"), /in front of the entrance/);
  }));

test("a date on the page is asked about once and stays quiet the next week", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.send("Mia");
    w.edit("## Check-in and check-out", "Last updated January 6.\n## Check-in and check-out");
    assert.equal(await w.draft("Mia"), "");
    await w.answer(/Last updated/, "metadata");
    assert.equal(await w.draft("Mia"), "");
    w.edit("Last updated January 6.", "Last updated January 13.");
    assert.equal((await w.waiting()).length, 0, "not asked again");
    assert.equal(await w.draft("Mia"), "");
  }));

test("a fixed word sends nothing, and the rule still reaches its readers when it really changes", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.send("Mia");
    w.edit("every day.", "each day.");
    await w.answer(/each day/, "unchanged");
    assert.equal(await w.draft("Mia"), "");
    w.edit("10:00 PM to 8:00 AM** each day.", "11:00 PM to 8:00 AM** each day.");
    assert.equal((await w.waiting()).length, 0, "only a clock time changed");
    assert.match(await w.draft("Mia"), /11:00 PM/);
  }));

for (const readers of ["parking", "everybody", "unchanged"])
  test(`the heading's price goes to ${readers} independently of the two rules below`, () =>
    world(HARBOR, async (w) => {
      await w.add("Sam", { parking: "yes" });
      await w.add("Ana", { pets: "yes" });
      await w.add("Mia");
      await w.add("Lia", { link: true });
      const names = ["Sam", "Ana", "Mia", "Lia"];
      const heading = (price: number) => `Extras at $${price} per night`;
      const lines = "- Drivers use level B1.\n- Animals need a lead.";
      const end = "## Trash and recycling";
      w.edit(end, `## ${heading(18)}\n\n${lines}\n\n${end}`);
      await w.answer(/Drivers use/, "parking");
      await w.answer(/Animals need/, "pets");
      for (const name of names) if ((await w.row(name)).message) await w.send(name);
      for (const [from, to] of [
        [18, 25],
        [25, 18],
      ]) {
        w.edit(heading(from), heading(to));
        const questions = (await w.store.deskWithReviews(HARBOR)).reviews.filter((c) => c.pending);
        assert.equal(questions.length, from === 18 ? 1 : 0);
        if (questions.length) await w.press(questions[0], readers);
        assert.equal((await w.waiting()).length, 0);
        const drafts = await Promise.all(names.map((name) => w.draft(name)));
        const recipients = names.filter((_, i) => drafts[i]);
        assert.deepEqual(recipients, readers === "everybody" ? names : readers === "parking" ? ["Sam", "Lia"] : []);
        for (const name of recipients) {
          const draft = drafts[names.indexOf(name)];
          assert(!draft.includes("There's a new rule"), draft);
          assert(draft.includes(`${heading(to)}:\n${lines}`), draft);
          if (name !== "Lia" && !(name === "Mia" && from === 18)) {
            assert(draft.includes(`Before:\n${heading(from)}:\n${lines}\nNow:\n${heading(to)}:\n${lines}`), draft);
          } else assert(!draft.includes("Before:"), draft);
          await w.send(name);
        }
      }
    }));

test("the second-car fee reaches only who has two cars, without a question", () =>
  world(PINE, async (w) => {
    await w.add("Mia");
    await w.add("Ona", { parking: "yes" });
    await w.add("Dos", { parking: "more" });
    for (const name of ["Mia", "Ona", "Dos"]) await w.send(name);
    w.edit("$12 per night", "$15 per night");
    assert.equal((await w.waiting()).length, 0);
    assert.equal(await w.draft("Mia"), "");
    assert.equal(await w.draft("Ona"), "", "one car");
    assert.match(await w.draft("Dos"), /\$15 per night/);
  }));

for (const [building, find, replace] of [
  [HARBOR, "**9:00 AM and 10:00 PM**", "**9:00 AM and 9:00 PM**"],
  [PINE, "Visitors may come until **9:00 PM**", "Visitors may come until **8:00 PM**"],
])
  test(`visiting hours reach only who expects visitors, without a question: ${building}`, () =>
    world(building, async (w) => {
      await w.add("Mia");
      await w.add("Vic", { visitors: "yes" });
      await w.send("Mia");
      await w.send("Vic");
      w.edit(find, replace);
      assert.equal((await w.waiting()).length, 0);
      assert.equal(await w.draft("Mia"), "");
      assert.notEqual(await w.draft("Vic"), "");
    }));

// Removed words must be clearly identified as the old rule.
test("a ban that is taken out is never read as a ban", () =>
  world(HARBOR, async (w) => {
    await w.add("Rex", { pets: "yes" });
    await w.send("Rex");
    w.edit(`\n- ${BAN}`, "");
    if ((await w.waiting()).length) await w.answer(/Pets are not allowed/, "pets");
    const rex = await w.draft("Rex");
    assert.match(rex, /One line no longer applies\. It used to say: .Pets are not allowed/);
    assert.match(rex, /please ask us/i);
    assert.doesNotMatch(rex, /This line was removed here/);
    for (const line of rex.split("\n")) assert.doesNotMatch(line, /^\W*Pets are not allowed/, rex);
  }));

test("only the words that are gone stand after 'It used to say', never a line that still holds", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.send("Mia");
    w.edit(
      " Early check-in is possible only if the front desk confirms it in writing the same day; the unit may still be being cleaned.",
      "",
    );
    if ((await w.waiting()).length) await w.answer(/Early check-in/, "everybody");
    const mia = await w.draft("Mia");
    const used = /It used to say: .([^”"]*)/.exec(mia);
    assert(used, mia);
    assert.match(used[1], /Early check-in/);
    assert.doesNotMatch(used[1], /Check-in opens at/, "that line still holds");
    assert.match(mia, /no longer applies\. It used to say:[\s\S]*Now:\nCheck-in opens at/);
  }));

test("the same words under two headings: losing one of them is still told", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.send("Mia");
    w.edit("never in the chute.", "never in the chute.\n- Closed on Mondays.");
    w.edit("with your door code.", "with your door code.\n- Closed on Mondays.");
    await w.answerAll("everybody");
    await w.send("Mia");
    w.edit("with your door code.\n- Closed on Mondays.", "with your door code.");
    await w.answerAll("everybody");
    assert.match(await w.draft("Mia"), /no longer applies[\s\S]*Closed on Mondays/);
  }));

test("Sam's card shows the rule that is true today, also after the update is sent", () =>
  world(HARBOR, async (w) => {
    await w.add("Sam", { parking: "yes", wrong: ["parking"] });
    await w.send("Sam");
    assert.match(await w.card("Sam"), /\$18 per night/, "control: the card shows the rule");
    w.edit("**$18 per night**", "**$25 per night**");
    assert.match(await w.card("Sam"), /\$25 per night/);
    await w.send("Sam");
    assert.match(await w.card("Sam"), /\$25 per night/, "after sending");
  }));

test("Sam's card shows today's words while the desk has not answered yet", () =>
  world(HARBOR, async (w) => {
    await w.add("Sam", { parking: "yes", wrong: ["parking"] });
    await w.send("Sam");
    w.edit("must be booked in advance", "must be booked a day ahead");
    assert.match(await w.card("Sam"), /booked a day ahead/);
  }));

test("a guest with only the link reads 'If you come by car'", () =>
  world(HARBOR, async (w) => {
    await w.add("Leo", { link: true });
    await w.send("Leo");
    w.edit("**$18 per night**", "**$25 per night**");
    const leo = await w.draft("Leo");
    assert.match(leo, /If you come by car/);
    assert.match(leo, /\$25 per night/);
  }));

test("other words on Monday, nobody answers, a new price on Tuesday: still a question, no draft", () =>
  world(HARBOR, async (w) => {
    await w.add("Sam", { parking: "yes" });
    await w.send("Sam");
    w.edit("must be booked in advance", "must be booked a day ahead");
    assert.equal((await w.waiting()).length, 1);
    w.edit("**$18 per night**", "**$25 per night**");
    assert.equal((await w.waiting()).length, 1, "still asked");
    assert.equal(await w.draft("Sam"), "");
  }));

test("a date stamp with another month is asked about once more", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.send("Mia");
    w.edit("## Check-in and check-out", "Last updated January 13.\n## Check-in and check-out");
    await w.answer(/Last updated/, "metadata");
    w.edit("Last updated January 13.", "Last updated February 3.");
    assert.equal((await w.waiting()).length, 1);
    assert.equal(await w.draft("Mia"), "");
  }));

test("'only the wording changed' keeps the rule's readers, so next week's price asks nobody", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.add("Sam", { parking: "yes" });
    await w.send("Mia");
    await w.send("Sam");
    w.edit("and costs **$18 per night**", "and is **$18 per night**");
    await w.answer(/is \*?\*?\$18/, "unchanged");
    assert.equal(await w.draft("Sam"), "");
    w.edit("**$18 per night**", "**$25 per night**");
    assert.equal((await w.waiting()).length, 0);
    assert.equal(await w.draft("Mia"), "");
    assert.match(await w.draft("Sam"), /\$25/);
  }));

test("the garage: a rule that loses its first word is asked about again", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.add("Sam", { parking: "yes" });
    await w.send("Mia");
    await w.send("Sam");
    w.edit(...underParking("Drivers enter through the garage."));
    await w.answer(/enter through the garage/i, "parking");
    await w.send("Sam");
    w.edit("Drivers enter through the garage.", "Enter through the garage.");
    assert.equal((await w.waiting()).length, 1, "the saved readers do not stick");
    await w.answer(/Enter through the garage/, "everybody");
    assert.match(await w.draft("Mia"), /Enter through the garage/);
  }));

test("2 cars to 1 car is not a price or a time: the desk is asked", () =>
  world(HARBOR, async (w) => {
    await w.add("Ona", { parking: "yes" });
    await w.send("Ona");
    w.edit(...underParking("A permit is needed for 2 cars."));
    await w.answer(/permit/, "second-car");
    assert.equal(await w.draft("Ona"), "");
    w.edit("A permit is needed for 2 cars.", "A permit is needed for 1 car.");
    assert.equal((await w.waiting()).length, 1);
    await w.answer(/1 car/, "parking");
    assert.match(await w.draft("Ona"), /1 car/);
  }));

test("a rule that narrows still reaches who it no longer covers", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.send("Mia");
    w.edit(...underParking("Everybody registers at the desk."));
    await w.answer(/registers at the desk/, "everybody");
    await w.send("Mia");
    w.edit("Everybody registers at the desk.", "Drivers register at the desk.");
    await w.answer(/Drivers register/, "parking");
    assert.match(await w.draft("Mia"), /Drivers register at the desk/);
  }));

test("a message marked as sent while a rule waits does not count the rule as told: update, first message, link", () =>
  world(HARBOR, async (w) => {
    // Nia and Leo exist before the edit (the quiz pauses after it) and get their first message while the rule waits.
    await w.add("Sam", { parking: "yes" });
    await w.add("Nia");
    await w.add("Leo", { link: true });
    await w.send("Sam");
    w.edit("**$18 per night**", "**$25 per night**");
    w.edit(...underParking("The front door is closed this week."));
    for (const name of ["Sam", "Nia", "Leo"]) await w.send(name);
    await w.answer(/front door/, "everybody");
    for (const name of ["Sam", "Nia", "Leo"]) assert.match(await w.draft(name), /front door is closed/, name);
  }));

test("price up and back down: only who was told gets a correction, with no question", () =>
  world(HARBOR, async (w) => {
    await w.add("Mia");
    await w.add("Sam", { parking: "yes" });
    await w.send("Mia");
    await w.send("Sam");
    w.edit("**$18 per night**", "**$25 per night**");
    assert.equal((await w.waiting()).length, 0);
    assert.equal(await w.draft("Mia"), "");
    assert.match(await w.draft("Sam"), /\$25/);
    await w.send("Sam");
    w.edit("**$25 per night**", "**$18 per night**");
    assert.equal((await w.waiting()).length, 0);
    assert.equal(await w.draft("Mia"), "");
    assert.match(await w.draft("Sam"), /\$18/);
  }));

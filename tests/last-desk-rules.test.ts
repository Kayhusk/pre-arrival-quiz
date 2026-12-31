import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, checkedRecordings, recordedQuizzes, readRules } from "./store-fixture.ts";
import { dayInZone, addDays } from "../src/dates.ts";
import { config, getBuilding } from "../src/config.ts";
import { rulesAbout } from "../src/rules-page.ts";
import type { StayAnswer } from "../src/stay.ts";
import { deskPage } from "../src/desk-view.ts";
import { resultPage } from "../src/views.ts";

async function sent(
  store: Store,
  name: string,
  trip: Record<string, StayAnswer>,
  half = false,
  buildingId = "harbor-lofts",
  unsure = "",
) {
  const arrival = await store.createArrival({
    buildingId,
    guestName: name,
    arrivalDate: addDays(dayInZone(getBuilding(buildingId).timeZone, store.now()), 1),
  });
  const start = await store.start(arrival.token),
    quiz = await store.quiz(start.quizId);
  const stay = await store.saveStay(arrival.token, start.id, start.revision, trip);
  const answers = Object.fromEntries(
    quiz.questions.map((q) => [
      q.id,
      q.id === unsure
        ? { unsure: true, optionIds: [] }
        : {
            unsure: false,
            optionIds: half && q.id === "parking" ? q.correctOptionIds.slice(0, 1) : q.correctOptionIds,
          },
    ]),
  );
  const saved = await store.save(arrival.token, start.id, stay.revision, answers);
  await store.submit(arrival.token, start.id, saved.revision);
  return {
    arrival,
    attempt: start,
    row: async () => (await store.desk(buildingId)).find((r) => r.arrival.id === arrival.id)!,
  };
}

test("an applicable before-arrival rule missed only in part needs contact, without changing the score", async () => {
  const store = new Store();
  await store.init();
  try {
    const guest = await sent(store, "Hugo", { parking: "yes" }, true),
      row = await guest.row();
    assert.equal(row.state, "contact");
    assert.equal(row.attempt!.result!.questions.find((q) => q.questionId === "parking")!.score, 2);
    assert.equal((await store.manager("harbor-lofts")).rules.find((r) => r.ruleId === "garage-booking")!.incomplete, 1);
  } finally {
    await store.close();
  }
});

test("a correct car answer still needs arranging after Works, until a desk action; help reopens it", async () => {
  const store = new Store();
  await store.init();
  try {
    const guest = await sent(store, "Tom", { parking: "yes", "check-in": "yes" });
    await store.reply(guest.arrival.token, guest.attempt.id, "parking", "works");
    let row = await guest.row();
    assert.equal(row.state, "quiet");
    assert(row.issues.some((i) => i.place.place === "quiet" && i.works));
    assert(!row.issues.some((i) => i.place.place === "quiet" && i.question.topics?.includes("check-in")));
    assert(row.message.includes("$18") && row.message.includes("2.0 m"));
    assert(!row.message.includes("isn't arranged yet"));
    const page = deskPage("harbor-lofts", [row], "http://127.0.0.1:8813", store.now());
    // The line names the car and the arrival. This set never asked about the arrival, so it can't say "Answered right".
    assert(page.includes('value="arranged"') && page.includes("Coming by car · Arriving early or late"));
    assert(!page.includes("Answered right"));
    await store.mark(guest.arrival.id, guest.attempt.id, "arranged", "", row.actions.revision);
    row = await guest.row();
    assert(row.actions.settledAt);
    assert(row.message.includes("$18") && !row.message.includes("isn't arranged yet"));
    await store.reply(guest.arrival.token, guest.attempt.id, "parking", "help");
    row = await guest.row();
    assert.equal(row.state, "contact");
    assert.equal(row.actions.settledAt, null);
  } finally {
    await store.close();
  }
});

test("arriving early or late: without a question on exactly that, a question on the door code doesn't count as told", async () => {
  const quizzes = structuredClone(recordedQuizzes()),
    quiz = quizzes.find((q) => q.buildingId === "harbor-lofts")!;
  quiz.questions = quiz.questions.filter((q) => q.applicability?.kind !== "outside-checkin");
  assert(quiz.questions.some((q) => q.topics?.includes("check-in")));
  const store = new Store();
  await store.init({ loadCheckedQuizzes: async () => quizzes });
  try {
    const guest = await sent(store, "Noor", { "check-in": "yes" }),
      row = await guest.row(),
      page = resultPage(row.arrival, row.attempt!, row.quiz!, quiz, false, store.now());
    for (const text of ["4:00 PM", "Early check-in"]) {
      assert(row.message.includes(text), `message: ${text}`);
      assert(page.includes(text), `guest page: ${text}`);
    }
    assert(page.includes('id="topic-check-in"'));
  } finally {
    await store.close();
  }
});

test("arriving early or late: whoever was asked about exactly that reads no check-out rules on top", async () => {
  const quizzes = checkedRecordings(),
    quiz = quizzes.find((q) => q.buildingId === "harbor-lofts")!;
  assert(quiz.questions.some((q) => q.applicability?.kind === "outside-checkin"));
  const store = new Store();
  await store.init({ loadCheckedQuizzes: async () => quizzes });
  try {
    const guest = await sent(store, "Noor", { "check-in": "yes", parking: "yes" }),
      row = await guest.row(),
      page = resultPage(row.arrival, row.attempt!, row.quiz!, quiz, false, store.now()),
      card = page.slice(page.indexOf('id="topic-check-in"')).split("</section>")[0];
    assert.equal(row.quiz!.id, quiz.id);
    assert(row.message.includes("$18") && !/check-out costs/i.test(row.message));
    assert(!/check-out costs/i.test(card));
  } finally {
    await store.close();
  }
});

test("whoever arrives outside check-in hours stands under To arrange until somebody presses Arranged, also with every answer right", async () => {
  const store = new Store();
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings() });
  try {
    for (const [house, rule] of [
      ["harbor-lofts", "only if the front desk confirms it in writing"],
      ["pine-court", "There is no self check-in"],
    ]) {
      const guest = await sent(store, "Iris", { "check-in": "yes" }, false, house),
        desk = async () => deskPage(house, [await guest.row()], "http://127.0.0.1:8813", store.now());
      let row = await guest.row(),
        page = await desk();
      assert.deepEqual([row.state, row.arrange], ["quiet", "right"], house);
      assert(row.message.includes(rule) && !/check-out|missing key/i.test(row.message), row.message);
      assert(page.includes('value="arranged"') && page.includes("Copy message") && !page.includes("Nothing to do"));
      assert(page.includes("Answered right, but hasn&#39;t said if it works for them."));
      await store.reply(guest.arrival.token, guest.attempt.id, "check-in", "works");
      row = await guest.row();
      assert.deepEqual([row.state, row.arrange], ["quiet", "works"], house);
      // Something else missed on a later day: the line stays in sight, with the button.
      const later = {
        ...row,
        state: "tell" as const,
        arrival: { ...row.arrival, arrivalDate: addDays(row.arrival.arrivalDate, 2) },
      };
      page = deskPage(house, [later], "http://127.0.0.1:8813", store.now());
      assert(page.includes('value="arranged"') && !page.includes("Good to tell them (1)"));
      await store.mark(guest.arrival.id, guest.attempt.id, "arranged", "", row.actions.revision);
      page = await desk();
      assert(page.includes("Arranged at") && !page.includes('value="arranged"'));
      // What the guest reads: the rule they were asked about, nothing on leaving.
      const read = resultPage(row.arrival, row.attempt!, row.quiz!, row.quiz!, false, store.now()),
        card = read.slice(read.indexOf('id="topic-check-in"')).split("</section>")[0];
      assert(card.includes(rule) && !/check-out is|missing key/i.test(card), card);
    }
  } finally {
    await store.close();
  }
});

test("a small thing missed doesn't turn a message about something to arrange into a friendly note", async () => {
  const store = new Store();
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings() });
  try {
    const small = checkedRecordings()
      .find((q) => q.buildingId === "harbor-lofts")!
      .questions.find((q) => q.id === "quiet-hours")!;
    const opens = async (trip: Record<string, StayAnswer>) => {
      const row = await (await sent(store, "Mina", trip, false, "harbor-lofts", small.id)).row();
      assert.equal(row.state, "tell");
      return row.message;
    };
    assert(/good to know/.test(await opens({ "check-in": "no", parking: "no" })));
    for (const trip of [{ "check-in": "yes" }, { parking: "yes" }] as Record<string, StayAnswer>[]) {
      const message = await opens(trip);
      assert(!/good to know/.test(message) && message.includes("Does all of this work for you?"), message);
    }
  } finally {
    await store.close();
  }
});

test("a guest with nothing to do has no message waiting that nobody can see", async () => {
  const store = new Store();
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings() });
  try {
    const row = await (
      await sent(store, "Leo", { visitors: "yes", pets: "no", parking: "no", "check-in": "no" })
    ).row();
    assert.deepEqual([row.state, row.arrange, row.message], ["ok", "", ""]);
  } finally {
    await store.close();
  }
});

test("a car yes gets every parking rule even when the quiz only asks about towing", async () => {
  const quizzes = structuredClone(recordedQuizzes()),
    quiz = quizzes.find((q) => q.buildingId === "harbor-lofts")!;
  const parking = quiz.questions.find((q) => q.id === "parking")!;
  const quote = "A car parked in the garage without a booking is towed at the owner's expense.";
  parking.quotes = [quote];
  parking.correctOptionIds = ["a"];
  parking.options = ["A booking is needed", "Any empty space is fine", "Pay when leaving", "Visitors park free"].map(
    (text, i) => ({ id: String.fromCharCode(97 + i), text, quote }),
  );
  const store = new Store();
  await store.init({ loadCheckedQuizzes: async () => quizzes });
  try {
    const guest = await sent(store, "Ella", { parking: "yes" }),
      row = await guest.row();
    for (const text of ["2.0 m", "$18", "Street parking", "towed"]) assert(row.message.includes(text), text);
    assert(row.message.includes("Coming by car:") && !row.message.includes("If you are coming by car:"));
  } finally {
    await store.close();
  }
});

test("an Arrival heading carries the concierge hours, while a mixed pets heading does not carry smoking", () => {
  const words = (id: string) => config.topics.find((t) => t.id === id)!.words;
  assert(rulesAbout(readRules("pine-court"), words("check-in")).some((rule) => rule.includes("11:00 PM")));
  assert(!rulesAbout(readRules("harbor-lofts"), words("pets")).some((rule) => /smoking/i.test(rule)));
  for (const house of ["harbor-lofts", "pine-court"])
    for (const topic of config.topics.filter((t) => t.stay)) {
      const rules = rulesAbout(readRules(house), topic.words);
      assert(
        !rules.some((rule) => rules.some((other) => other !== rule && other.includes(rule))),
        `${house} ${topic.id}`,
      );
    }
});

test("Works never removes an animal prohibition from a message, including when another topic needs help", async () => {
  const store = new Store();
  await store.init();
  try {
    const guest = await sent(store, "Priya", { pets: "yes", parking: "yes" });
    await store.reply(guest.arrival.token, guest.attempt.id, "pets", "works");
    await store.reply(guest.arrival.token, guest.attempt.id, "parking", "help");
    const row = await guest.row();
    assert(row.message.includes("Bringing an animal: Pets are not allowed"));
    assert(!row.message.includes("isn't arranged yet"));
  } finally {
    await store.close();
  }
});

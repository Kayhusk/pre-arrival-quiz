import { recordedQuizzes } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guestMessage } from "../src/message.ts";
import type { MessageFacts, Told } from "../src/message.ts";
import { riskOf } from "../src/triage.ts";
import type { Quiz, Question } from "../src/model.ts";

import { generationPanel } from "../src/generation-view.ts";
import { home, registration } from "../src/views.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { enableLive } from "../src/live.ts";
import { handler } from "../src/http.ts";
import type { GenerationRun } from "../src/generation-store.ts";

const quizzes = [
  ...(JSON.parse(readFileSync("fixtures/recorded-live-0.2.0.json", "utf8")) as Quiz[]),
  ...recordedQuizzes(),
];
const told = (question: Question, more: Partial<Told> = {}): Told => ({
  question,
  risk: riskOf(question, "maybe"),
  arrange: question.beforeArrival,
  works: false,
  result: {
    questionId: question.id,
    ruleId: question.ruleId,
    score: 0,
    missedOptionIds: question.correctOptionIds,
    wrongOptionIds: [],
    unsure: true,
    leftOpen: false,
  },
  ...more,
});
const write = (missed: Told[], page: string, more: Partial<MessageFacts> = {}) =>
  guestMessage({
    hello: "Hi Ana, this is the front desk.",
    arriving: "tomorrow, Wed, Dec 30",
    past: false,
    rules: "/rules/x",
    missed,
    unasked: [],
    help: [],
    tell: false,
    blank: false,
    page,
    stands: () => true,
    ...more,
  } as MessageFacts);
const lines = (message: string) => message.split("\n").filter((line) => line.startsWith("- "));

test("the message carries everything the guest missed: what has to be arranged first, then the costliest, one line per heading, no sentence twice", () => {
  for (const quiz of quizzes) {
    const message = write(
        quiz.questions.map((q) => told(q)),
        quiz.rulesText,
      ),
      list = lines(message),
      headings = quiz.questions.map((q) => q.condition);
    assert.equal(list.length, new Set(headings).size);
    assert(
      message.includes("Here are all the house rules: /rules/x") &&
        message.includes("Does all of this work for you? If something doesn't, just tell us here."),
    );
    const sentences = list.map((line) => line.slice(line.indexOf(": ") + 2));
    assert.equal(new Set(sentences).size, sentences.length);
    const order = list.map((line) => {
      const under = quiz.questions.filter((q) => line.startsWith(`- ${q.condition}:`)),
        first = under.some((q) => q.beforeArrival);
      return {
        first,
        risk: Math.max(...under.filter((q) => !first || q.beforeArrival).map((q) => riskOf(q, "maybe"))),
      };
    });
    assert.deepEqual(
      order,
      order.toSorted((x, y) => Number(y.first) - Number(x.first) || y.risk - x.risk),
    );
  }
  // One thing about parking no longer pushes out the smoking fee and the door code.
  const [harbor] = quizzes,
    message = write(
      harbor.questions.map((q) => told(q)),
      harbor.rulesText,
    );
  for (const words of [
    "A spot must be booked in advance",
    "The cleaning fee for smoking is $300.",
    "Your door code arrives by SMS",
  ])
    assert(message.includes(words), words);
  assert.equal(write([told(harbor.questions[0])], harbor.rulesText, { stands: () => false }), "");
  // Where nothing depends on the answer, nothing is asked.
  const tell = write([told(harbor.questions[0])], harbor.rulesText, { tell: true });
  assert(
    tell.includes("This is good to know for your stay.") &&
      tell.includes("If you have a question, just reply here.") &&
      !tell.includes("?"),
  );
});

test("who asked for help is asked what they need; Works keeps the rule without claiming an arrangement state", () => {
  const [harbor] = quizzes,
    parking = harbor.questions.find((q) => q.ruleId === "garage-booking")!;
  assert(
    write([], harbor.rulesText, { help: ["parking", "visitors"] }).endsWith(
      "You asked for help with parking and visitors. What can we do for you? Just reply here.",
    ),
  );
  assert(write([], harbor.rulesText, { help: [""] }).includes("You asked us to write to you."));
  // One question in the whole message, also when there is more to read.
  const both = write([told(parking)], harbor.rulesText, { help: ["visitors"] });
  assert(both.includes(`Please also read this before you come.\n- ${parking.condition}:`));
  assert.equal(both.split("?").length, 2);
  const works = write([told(parking, { works: true })], harbor.rulesText);
  assert(
    works.includes("$18") && works.includes("2.0 m") && works.includes("If you have a question, just reply here."),
  );
  assert(!works.includes("isn't arranged yet"));
});

test("a guest who answered nothing gets a short message: read the rules, and what we have to know", () => {
  for (const quiz of quizzes.slice(0, 2)) {
    const settle = quiz.questions.filter((q) => q.beforeArrival),
      message = write(
        settle.map((q) => told(q)),
        quiz.rulesText,
        { blank: true },
      );
    assert(
      message.startsWith(
        "Hi Ana, this is the front desk. The questions came back without answers, so please read the house rules before you come: /rules/x",
      ),
    );
    for (const q of settle.filter((q) => !q.everyone))
      assert(message.includes(`- ${q.condition.replace(/^If y/, "Y")}`));
    assert.equal(
      message.includes("There is no self check-in"),
      settle.some((q) => q.everyone),
    );
    assert(
      !/before you/.test(
        write(
          settle.map((q) => told(q)),
          quiz.rulesText,
          { blank: true, past: true },
        ),
      ),
    );
  }
});

test("questions stay readable through a running, held, failed and finished job", () => {
  const quiz = quizzes[0];
  function show(status: string, report: Record<string, unknown>) {
    const run = {
      id: "run",
      buildingId: quiz.buildingId,
      startedAt: "2026-12-29T10:31:00Z",
      finishedAt: null,
      status,
      rulesHash: quiz.rulesHash,
      quizId: status === "active" ? quiz.id : null,
      report,
    } as GenerationRun;
    return generationPanel(quiz.buildingId, true, quiz, run, null, undefined, true).replaceAll("&#39;", "'");
  }
  const page = show("active", {
    written: 14,
    accepted: 10,
    selected: 8,
    cost: { knownUsd: 0.1199, complete: true },
    rejections: [{ rule: "secret-name" }],
  });
  assert(page.includes("The new questions are ready.") && page.includes("It cost about $0.12."));
  assert(!page.includes("secret-name") && !page.includes(quiz.rulesHash));
  for (const q of quiz.questions) assert(page.includes(q.prompt.replaceAll("&", "&amp;")), q.prompt);
  const running = show("running", { step: "check" });
  assert(running.includes("Checking the questions") && !running.includes('action="/manager/quizzes"'));
  const held = show("pending", { missingTopics: ["parking", "noise"] });
  assert(held.includes("Try again") && held.includes("Use them anyway") && held.includes(" or "));
  assert.match(show("failed", { error: "not_enough_checked" }), /Fewer than 5 questions/);
  assert.match(show("failed", { error: "other", message: "hidden" }), /Something went wrong/);
  assert(!show("failed", { error: "other", message: "hidden" }).includes(">hidden<"));
});

test("the booking form says which days can be chosen before anybody chooses one", () => {
  assert(
    registration("harbor-lofts", new Date("2026-12-29T17:00:00Z")).includes(
      'id="days">From today to Tue, Jan 12, 2027.</p>',
    ),
  );
});

test("only the separate AI quizzes page shows how to make a quiz", async () => {
  const quiz = quizzes[0],
    panel = generationPanel(quiz.buildingId, true, quiz, null);
  assert(panel.includes("Write new questions") && panel.includes("a second AI checks them"));
  assert(!generationPanel(quiz.buildingId, false, quiz, null).includes('action="/manager/quizzes"'));
  const start = home();
  assert(start.includes('href="/manager"') && !start.includes("#quiz-making"));
  const store = new Store("memory://");
  await store.init();
  enableLive(store, "http://127.0.0.1:0", {});
  store.generation!.source.fetcher = async () =>
    new Response(quiz.rulesText, { headers: { "content-type": "text/markdown" } });
  const server = createServer(handler(store, "http://127.0.0.1:0"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const at = server.address();
    assert(at && typeof at !== "string");
    const page = await (await fetch(`http://127.0.0.1:${at.port}/manager/quizzes?building=${quiz.buildingId}`)).text();
    assert(/<main class="staff" id="content"><section class="todo" id="quiz-making">/.test(page));
  } finally {
    server.closeAllConnections();
    server.close();
    await store.close();
  }
});

import { readRules } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { Store } from "./store-fixture.ts";
import { managerPage } from "../src/staff.ts";
import { handler } from "../src/http.ts";
import { sourceHash } from "../src/rules.ts";
import { recordedProvider } from "../src/quizzes.ts";
import type { Quiz } from "../src/model.ts";

const building = "pine-court";
const now = () => new Date("2026-12-29T17:00:00Z");
async function changeQuiz(store: Store, edit: (quiz: Quiz) => void) {
  const quiz = await store.currentQuiz(building);
  quiz.id += "-next";
  edit(quiz);
  await store.init({ loadCheckedQuizzes: async () => [quiz] }, { migrations: false });
  await store.db.query("UPDATE current_quizzes SET quiz_id=$1 WHERE building_id=$2", [quiz.id, building]);
}
async function guest(store: Store, changes: Record<string, string[] | "unsure">) {
  const { token } = await store.createArrival({
    buildingId: building,
    arrivalDate: "2026-12-30",
    guestName: "Sample guest",
  });
  const start = await store.start(token);
  const quiz = await store.quiz(start.quizId);
  const answers = Object.fromEntries(
    quiz.questions.map((q) => {
      const answer = changes[q.id] ?? q.correctOptionIds;
      return [q.id, { optionIds: answer === "unsure" ? [] : answer, unsure: answer === "unsure" }];
    }),
  );
  const saved = await store.save(token, start.id, start.revision, answers);
  await store.submit(token, saved.id, saved.revision, true);
}

test("all eight saved Pine Court questions survive the kitchen edit and a failed refresh", async () => {
  let rules = readRules(building);
  const store = new Store(
    "memory://",
    () => {
      if (!rules) throw Error("offline");
      return rules;
    },
    now,
  );
  await store.init(recordedProvider);
  try {
    const quiz = await store.currentQuiz(building);
    const misses = Object.fromEntries(quiz.questions.map((q) => [q.id, "unsure" as const]));
    await guest(store, misses);
    const original = await store.manager(building);
    assert.equal(
      original.rules.reduce((n, r) => n + r.questions.length, 0),
      8,
    );
    rules = rules.replace("full kitchen", "complete kitchen");
    assert.deepEqual((await store.manager(building)).rules, original.rules);
    rules = "";
    assert.deepEqual((await store.manager(building)).rules, original.rules);
  } finally {
    await store.close();
  }
});

test("unrelated edits and an outage preserve the ranking but never feed the writer", async () => {
  let rules = readRules(building);
  const store = new Store(
    "memory://",
    () => {
      if (!rules) throw Error("offline");
      return rules;
    },
    now,
  );
  await store.init();
  const server = createServer(handler(store, "http://127.0.0.1:0"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert(addr && typeof addr !== "string");
    const url = "http://127.0.0.1:" + addr.port;
    await guest(store, { pool: ["a"] });
    await guest(store, { pool: ["a"] });
    const original = await store.manager(building);
    rules = rules.replace("full kitchen", "complete kitchen");
    const edited = await store.manager(building);
    assert.notEqual(edited.rulesHash, original.rulesHash);
    assert.equal(edited.firstAttempts, 2);
    assert.deepEqual(edited.rules, original.rules);
    assert.deepEqual((await store.manager(building, { includeDemo: false })).rules, []);
    rules = "";
    const cached = await (await fetch(url + "/api/manager?buildingId=" + building)).json();
    assert.equal(cached.rulesAvailable, false);
    assert.equal(cached.rulesReadAt, now().toISOString());
    assert.deepEqual(cached.rules, JSON.parse(JSON.stringify(original.rules)));
    const page = await (await fetch(url + "/manager?building=" + building)).text();
    assert.match(page, /These are from Tue, Dec 29, 12:00 PM/);
    assert.match(page, /2 of 2 guests answered/);
    assert.match(page, /open until 10:00 PM/);
    assert.doesNotMatch(page, /no list|Nobody has answered/);
    rules = readRules(building);
    assert.doesNotMatch(await (await fetch(url + "/manager?building=" + building)).text(), /These are from/);
  } finally {
    server.closeAllConnections();
    server.close();
    await store.close();
  }
});

test("changed option evidence retires only those answers, even when the saved page is used", async () => {
  let rules = readRules(building);
  const store = new Store(
    "memory://",
    () => {
      if (!rules) throw Error("offline");
      return rules;
    },
    now,
  );
  await store.init();
  try {
    await guest(store, { pool: ["a"] });
    await guest(store, { pool: ["a"] });
    rules = rules.replace("8:00 AM to 8:00 PM", "8:00 AM to 7:00 PM");
    const changed = await store.manager(building);
    assert.equal(changed.firstAttempts, 2);
    assert.equal(changed.earlierAttempts, 0);
    assert.equal(changed.earlierAnswers, 2);
    assert(!changed.rules.some((r) => r.ruleId === "pool-access"));
    assert.match(managerPage(building, changed), /2 answers/);
    await changeQuiz(store, (quiz) => {
      quiz.rulesText = rules;
      quiz.rulesHash = sourceHash(rules);
      const option = quiz.questions.find((q) => q.id === "pool")!.options[0];
      option.quote = option.quote.replace("8:00 AM to 8:00 PM", "8:00 AM to 7:00 PM");
    });
    await guest(store, { deposit: ["a"] });
    const report = await store.manager(building);
    assert.equal(report.firstAttempts, 3);
    assert.equal(report.rules.find((r) => r.ruleId === "damage-policy")!.shown, 3);
    const pool = report.rules.find((r) => r.ruleId === "pool-access")!;
    assert.deepEqual([pool.didntKnow, pool.shown], [0, 1]);
    assert.deepEqual(pool.before, { didntKnow: 2, shown: 2 });
    assert.match(managerPage(building, report), /Before the house rules changed, 2 of 2/);
    assert.equal((await store.manager(building, { includeDemo: false })).firstAttempts, 1);
    rules = "";
    assert.deepEqual((await store.manager(building)).rules, report.rules);
    assert.deepEqual((await store.manager(building, { includeDemo: false })).rules, []);
    rules = "All previous rules have been withdrawn.";
    const gone = await store.manager(building);
    assert.deepEqual([gone.firstAttempts, gone.earlierAttempts, gone.rules], [0, 3, []]);
    assert.match(managerPage(building, gone), /The house rules have changed/);
  } finally {
    await store.close();
  }
});

test("two questions about one rule still count the guest once, and the quote follows the wrong choice", async () => {
  let rules = readRules(building);
  const store = new Store("memory://", () => rules, now);
  await store.init();
  try {
    await changeQuiz(store, (quiz) => {
      const pool = quiz.questions.find((q) => q.id === "pool")!;
      quiz.questions = [
        { ...pool, id: "pool-days", prompt: "Which days can you swim?", contextQuotes: ["No glass near the pool."] },
        ...quiz.questions.filter((q) => q.id !== "deposit"),
      ];
    });
    await guest(store, { pool: ["a"] });
    const report = await store.manager(building);
    const pool = report.rules.find((r) => r.ruleId === "pool-access")!;
    assert.deepEqual([pool.shown, pool.didntKnow, pool.wrong], [1, 1, 1]);
    assert.equal(pool.questions.length, 2);
    assert.equal(pool.prompt, "What's true about the pool?");
    assert.equal(pool.mostCommonWrongPick, "It's open until 10:00 PM");
    assert.equal(pool.mostCommonWrongQuote, "The pool is open **8:00 AM to 8:00 PM**.");
    rules = rules.replace("No glass near the pool.", "");
    const partial = await store.manager(building);
    const one = partial.rules.find((r) => r.ruleId === "pool-access")!;
    assert.deepEqual([one.shown, one.wrong, one.questions.length, one.before], [1, 1, 1, null]);
    assert.match(managerPage(building, partial), /1 answer is left out/);
  } finally {
    await store.close();
  }
});

test("manager API counts identical questions across quiz IDs but keeps different choices and keys separate", async () => {
  const store = new Store("memory://", readRules, now);
  await store.init();
  const server = createServer(handler(store, "http://127.0.0.1:0"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await guest(store, { deposit: ["a"], pool: ["a"] });
    await changeQuiz(store, (quiz) => {
      quiz.questions.find((q) => q.id === "deposit")!.id = "money";
    });
    await guest(store, { money: "unsure" });
    await guest(store, { money: [] });
    await changeQuiz(store, (quiz) => {
      quiz.questions.find((q) => q.id === "money")!.options[0].text = "No <deposit>";
    });
    await guest(store, {});
    await changeQuiz(store, (quiz) => {
      quiz.questions.find((q) => q.id === "money")!.correctOptionIds = ["c"];
    });
    await guest(store, {});
    const addr = server.address();
    assert(addr && typeof addr !== "string");
    const url = "http://127.0.0.1:" + addr.port;
    const response = await fetch(url + "/api/manager?buildingId=" + building);
    assert.equal(response.status, 200);
    const report: Awaited<ReturnType<Store["manager"]>> = await response.json();
    assert(!JSON.stringify(report).includes("Sample guest"));
    const row = report.rules.find((r) => r.ruleId === "damage-policy")!;
    assert.deepEqual([row.shown, row.incomplete, row.unsure, row.leftOpen, row.before], [5, 1, 1, 1, null]);
    assert.equal(row.questions.length, 3);
    const q = row.questions.find((q) => q.shown === 3)!;
    assert.deepEqual(
      q.options.map((o) => [o.correct, o.picked]),
      [
        [true, 1],
        [false, 0],
        [true, 0],
        [false, 0],
      ],
    );
    assert.deepEqual([q.unsure, q.leftOpen], [1, 1]);
    const pool = report.rules.find((r) => r.ruleId === "pool-access")!;
    assert.equal(pool.mostCommonWrongQuote, "The pool is open **8:00 AM to 8:00 PM**.");
    const page = await (await fetch(url + "/manager?building=" + building)).text();
    assert.match(page, /10:00 PM[^<]*<\/p>\s*<blockquote[^>]*>&ldquo;The pool is open 8:00 AM to 8:00 PM/);
    assert.match(page, /No &lt;deposit&gt;/);
    assert(!page.includes("<deposit>"));
    assert.match(page, /1 of 3/);
    assert.match(page, /%<\/strong>.*missed it \(\d+ of 5 guests\)/);
    // While there are few guests in all, that is said once above the list, and not at every rule.
    const few = page.indexOf("Wait until 10 guests have answered before you change a house rule.");
    assert(few > 0 && few < page.indexOf('class="missed"') && !page.includes("Few guests so far"));
    assert(
      page.includes("/manager/quizzes?building=") &&
        !page.includes('id="quiz-making"') &&
        !page.includes('href="/desk'),
    );
  } finally {
    server.closeAllConnections();
    server.close();
    await store.close();
  }
});

test("ranking uses the share asked even when the less common question has fewer misses", async () => {
  const store = new Store("memory://", readRules, now);
  await store.init();
  try {
    const original = await store.currentQuiz(building);
    await changeQuiz(store, (quiz) => {
      const i = quiz.questions.findIndex((q) => q.id === "pool");
      assert(i >= 0);
      quiz.questions.splice(i, 1);
      quiz.weights = quiz.weights.slice(0, quiz.questions.length);
    });
    for (let i = 0; i < 3; i++) await guest(store, { deposit: "unsure" });
    await store.db.query("UPDATE current_quizzes SET quiz_id=$1 WHERE building_id=$2", [original.id, building]);
    for (let i = 0; i < 2; i++) await guest(store, { pool: "unsure" });
    const report = await store.manager(building);
    assert.deepEqual(
      report.rules.slice(0, 2).map((r) => [r.ruleId, r.didntKnow, r.shown]),
      [
        ["pool-access", 2, 2],
        ["damage-policy", 3, 5],
      ],
    );
  } finally {
    await store.close();
  }
});

import { addDays, dayInZone, readAt } from "../src/dates.ts";
import { config, getBuilding } from "../src/config.ts";
import { readRules, LiveStore, checkedRecordings, Store } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { managerPage } from "../src/staff.ts";
import { handler } from "../src/http.ts";
import { sourceHash } from "../src/rules.ts";
import { generationPanel } from "../src/generation-view.ts";
import { h } from "../src/view-common.ts";
import type { Quiz } from "../src/model.ts";

const building = "pine-court";
const instant = new Date();
const now = () => new Date(instant);
async function changeQuiz(store: Store, edit: (quiz: Quiz) => void) {
  const quiz = await store.currentQuiz(building);
  quiz.id += "-next";
  edit(quiz);
  await store.init({ loadCheckedQuizzes: async () => [quiz] }, { migrations: false });
  await store.db.query("UPDATE current_quizzes SET quiz_id=$1 WHERE building_id=$2", [quiz.id, building]);
}
async function guest(store: Store, changes: Record<string, string[] | "unsure">, buildingId = building) {
  const { token } = await store.createArrival({
    buildingId,
    arrivalDate: addDays(dayInZone(getBuilding(buildingId).timeZone, store.now()), 1),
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
  const store = new LiveStore(
    "memory://",
    () => {
      if (!rules) throw Error("offline");
      return rules;
    },
    now,
  );
  await store.init();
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

test("the manager sees the height most guests missed before the one wrong pick about towing", async () => {
  const house = "harbor-lofts";
  const store = new LiveStore("memory://", readRules, now);
  await store.init();
  try {
    const quiz = await store.currentQuiz(house);
    const garage = quiz.questions.find((q) => q.ruleId === "garage-booking")!;
    const height = garage.options.find((o) => o.quote.includes("2.0 m"))!;
    const tow = garage.options.find((o) => o.quote.includes("towed"))!;
    const partial = garage.correctOptionIds.filter((id) => id !== height.id);
    for (const picks of [
      partial,
      partial,
      [...garage.correctOptionIds, tow.id],
      "unsure" as const,
      garage.correctOptionIds,
      garage.correctOptionIds,
    ])
      await guest(store, { [garage.id]: picks }, house);
    const report = await store.manager(house);
    const row = report.rules[0];
    assert.deepEqual([row.shown, row.didntKnow, row.incomplete, row.wrong, row.unsure], [6, 4, 2, 1, 1]);
    const html = managerPage(house, report, now(), quiz);
    assert.match(html, /<strong>4 of 6<\/strong>.*guests missed it/);
    assert.doesNotMatch(html, /%<\/strong>|class="bar"/);
    const first = html.indexOf("Vehicles taller than 2.0 m");
    assert(first > 0 && first < html.indexOf("is towed"), "height comes before towing");
    assert.match(html, /2 guests missed this part/);
    assert.equal(row.mostCommonWrongPick, tow.text);
    for (let i = row.shown; i < config.smallSampleSize; i++) await guest(store, {}, house);
    const full = await store.manager(house);
    const atLimit = managerPage(house, full, now(), quiz);
    assert.match(atLimit, /%<\/strong>.*missed it/);
    assert(atLimit.includes(`(4 of ${config.smallSampleSize} guests)`));
    assert.match(atLimit, /class="bar"/);
    const mixed = managerPage(house, { ...full, rules: [row] }, now(), quiz);
    assert.match(mixed, /<strong>4 of 6<\/strong>.*guests missed it/);
    assert.doesNotMatch(mixed, /%<\/strong>|class="bar"/);
  } finally {
    await store.close();
  }
});

test("Questions shows every choice in order, marks the key and warns before replacement", async () => {
  const quiz = checkedRecordings()[0];
  const page = generationPanel(quiz.buildingId, true, quiz, null);
  const warning = page.indexOf("switch back");
  assert(warning >= 0 && warning < page.indexOf('action="/manager/quizzes"'));
  for (const [i, q] of quiz.questions.entries()) {
    const item = page.split('id="item-' + i + '"')[1].split("</ul>")[0];
    assert.equal((item.match(/<li/g) ?? []).length, 4);
    let last = -1;
    for (const option of q.options) {
      const label = q.correctOptionIds.includes(option.id) ? "Right" : "Wrong";
      const found = item.indexOf(">" + label + "</strong> " + h(option.text));
      assert(found > last, option.text);
      last = found;
    }
  }
  const disconnected = generationPanel(quiz.buildingId, false, quiz, null);
  assert(!disconnected.includes("switch back"));
  assert.doesNotMatch(disconnected, /README|[Ww]rite new questions/);
  const refused = generationPanel(quiz.buildingId, false, quiz, null, null, undefined, false, {
    error: "recorded_mode",
  });
  assert.equal(refused.match(/connect the AI/g)?.length, 1);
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
    const questions = await (await fetch(url + "/manager/quizzes?building=" + building)).text();
    assert(
      questions.includes(
        h("New questions can't be written here yet. Please ask whoever set this up to connect the AI."),
      ),
    );
    assert.match(questions, /The house rules have changed, so new guests get the house rules instead of questions/);
    assert.doesNotMatch(questions, /README|[Ww]rite new questions|action="\/manager\/quizzes"/);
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
    assert(page.includes("These are from " + readAt(cached.rulesReadAt, getBuilding(building).timeZone)));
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
    assert.equal(changed.earlierAnswers, 1);
    assert(!changed.rules.some((r) => r.ruleId === "pool-access"));
    assert.match(
      managerPage(building, changed),
      /Earlier answers to 1 question aren&#39;t counted here, because its rule changed\./,
    );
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
    assert.match(
      managerPage(building, { ...report, earlierAttempts: 2, totalArrivals: 5 }),
      /Only 3 guests have answers that still count here/,
    );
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
    assert.match(managerPage(building, partial), /Earlier answers to 1 question aren&#39;t counted here/);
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
    assert.match(page, /<strong>\d+ of 5<\/strong>.*guests missed it/);
    assert.doesNotMatch(page, /%<\/strong>|Write new questions with AI|Wait until/);
    // While there are few guests in all, that is said once above the list, and not at every rule.
    const few = page.indexOf("Only 5 guests have answered so far, so one guest changes these numbers a lot.");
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

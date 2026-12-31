import { recordedQuizzes, readRules } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  Store,
  aboutKinds,
  asWritten,
  relationKinds,
  verdict,
  visitorsAndParties,
  wordingKinds,
} from "./store-fixture.ts";
import { GenerationStore } from "../src/generation-store.ts";
import { QuizGeneration } from "../src/generation.ts";
import { writerTask } from "../src/generation-request.ts";
import type { Candidate } from "../src/generation-request.ts";
import type { AiClients, Usage } from "../src/ai-clients.ts";
import type { AskAgain } from "../src/learning.ts";
import { missedRules, sharedBelief } from "../src/learning.ts";
import { RuleSource } from "../src/rule-source.ts";
import { chooseCandidates } from "../src/selection.ts";
import { config } from "../src/config.ts";
import { handler } from "../src/http.ts";
import { enableLive } from "../src/live.ts";
import type { Quiz } from "../src/model.ts";
import { logTo } from "../src/run-log.ts";

logTo(() => {});

const house = "harbor-lofts",
  usage: Usage = { inputTokens: 1, outputTokens: 1, costUsd: 0.001, costKind: "reported" };
const recorded = recordedQuizzes().find((q) => q.buildingId === house)!,
  parking = recorded.questions.find((q) => q.topics?.includes("parking"))!;
/** Ten written questions: the eight recorded ones and the two topics this building also wants asked. */
const written = (): Candidate[] => [...asWritten(recorded.questions), ...visitorsAndParties()];
/** The writer's stand-in asks about the rule in other words, unless a test says otherwise. */
const otherSide = (q: Candidate): Candidate => ({
  ...q,
  question: "It is late and you are looking for a spot. What goes?",
});

async function setup() {
  let time = Date.parse("2026-12-29T17:00:00Z"),
    page = readRules(house);
  const now = () => new Date(time);
  const store = new Store("memory://", undefined, now);
  await store.init();
  const source = new RuleSource(store.db, "http://127.0.0.1:8813", {
    now,
    fetcher: (async () => new Response(page, { headers: { "content-type": "text/markdown" } })) as typeof fetch,
  });
  const asked: { again: AskAgain[]; count: number }[] = [],
    x = {
      asked,
      write: (): Candidate[] => written().map((q) => (q.rule === parking.ruleId ? otherSide(q) : q)),
      refuse: "",
    };
  const right = new Set<string>();
  const clients: AiClients = {
    ready: () => true,
    async write(_page, count, covered, _missing, _signal, _recover, again = []) {
      asked.push({ again, count });
      const questions = x
        .write()
        .filter((q) => !covered.includes(q.rule))
        .slice(0, count);
      for (const option of questions.flatMap((q) => q.options)) if (option.right) right.add(option.text);
      return { output: { questions }, model: "stub", usage };
    },
    async relation(_page, question, option) {
      return verdict(
        question === x.refuse ? "says_nothing" : right.has(option) ? "supports" : "contradicts",
        relationKinds,
      );
    },
    async wording() {
      return verdict("valid", wordingKinds);
    },
    async quoted(_quote, _question, option) {
      return verdict(right.has(option) ? "supports" : "contradicts", relationKinds);
    },
    async about() {
      return verdict("arrange", aboutKinds);
    },
  };
  store.rulesReader = (id) => source.recent(id);
  store.generation = new QuizGeneration(new GenerationStore(store.db, now), source, clients, now, (id) =>
    store.manager(id, { includeDemo: false }),
  );
  /** `wrong` of `all` guests pick the same wrong option about parking. */
  const guests = async (wrong: number, all: number, pick = 0, rule = parking.ruleId) => {
    for (let i = 0; i < all; i++) {
      const a = await store.createArrival({ buildingId: house, guestName: `Zebulon ${i}`, arrivalDate: "2026-12-30" }),
        s = await store.start(a.token),
        quiz = await store.quiz(s.quizId);
      const answers = Object.fromEntries(
        quiz.questions.map((q) => [
          q.id,
          {
            unsure: false,
            optionIds:
              q.ruleId === rule && i < wrong
                ? [
                    q.options
                      .filter((o) => !q.correctOptionIds.includes(o.id))
                      .sort((m, n) => m.text.localeCompare(n.text))[pick].id,
                  ]
                : q.correctOptionIds,
          },
        ]),
      );
      const saved = await store.save(a.token, s.id, 0, answers);
      await store.submit(a.token, s.id, saved.revision);
    }
  };
  const make = async () => {
    time += 60_000;
    const result = await store.generation!.make(house);
    time += 60_000;
    return result;
  };
  /** What the manager reads: one page if named, otherwise the counts and the page where questions are written. */
  const view = async (path?: string) => {
    const server = createServer(handler(store, "http://127.0.0.1:0"));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const at = server.address();
    assert(at && typeof at !== "string");
    try {
      const read = async (from: string) =>
        (await (await fetch(`http://127.0.0.1:${at.port}${from}?building=${house}`)).text()).replaceAll("&#39;", "'");
      return path ? await read(path) : (await read("/manager")) + (await read("/manager/quizzes"));
    } finally {
      server.closeAllConnections();
      server.close();
    }
  };
  return Object.assign(x, {
    store,
    guests,
    make,
    view,
    later: (seconds: number) => {
      time += seconds * 1000;
    },
    setPage: (text: string) => {
      page = text;
    },
  });
}
const wrongTexts = parking.options
  .filter((o) => !parking.correctOptionIds.includes(o.id))
  .map((o) => o.text)
  .sort((a, b) => a.localeCompare(b));

test("what most guests got wrong is asked again from another side, and the page compares before and since", async () => {
  const x = await setup();
  try {
    await x.guests(1, 1);
    assert.match(await x.view("/manager/quizzes"), /Only 1 guest has answered questions about these rules/);
    await x.guests(2, 2);
    assert.match(await x.view("/manager/quizzes"), /Only 3 guests have answered questions about these rules/);
    await x.guests(8, 9);
    assert.match(await x.view("/manager"), /Write new questions with AI/);
    assert.match(
      await x.view("/manager/quizzes"),
      /another way of asking about what most guests missed:[\s\S]+Parking: 11 of 12 guests missed it\. Their most common wrong answer was/,
    );
    const result = await x.make();
    assert.equal(result.status, "active");
    const [item] = x.asked[0].again;
    assert.equal(x.asked.length, 1);
    assert.equal(x.asked[0].again.length, 1);
    assert.equal(item.rule, parking.ruleId + "-again");
    assert.deepEqual(item.shared_wrong_answer, { text: wrongTexts[0], picked_by: 11 });
    assert.deepEqual([item.guests_asked, item.guests_who_missed_it], [12, 11]);
    assert.deepEqual(item.earlier_questions, [parking.prompt]);
    const page = readRules(house).replaceAll("**", "");
    assert(item.sentences.length && item.sentences.every((s) => page.includes(s)));
    assert(!JSON.stringify(x.asked).includes("Zebulon"));
    const quiz = await x.store.currentQuiz(house),
      question = quiz.questions.find((q) => q.ruleId === parking.ruleId)!;
    assert.notEqual(question.prompt, parking.prompt);
    // The page alone decides what is right.
    assert.deepEqual(
      question.options
        .filter((o) => question.correctOptionIds.includes(o.id))
        .map((o) => o.text)
        .sort(),
      parking.options
        .filter((o) => parking.correctOptionIds.includes(o.id))
        .map((o) => o.text)
        .sort(),
    );
    assert.equal(quiz.generation!.strategy, "by risk and past mistakes");
    assert.deepEqual(quiz.generation!.learned, [
      {
        ruleId: parking.ruleId,
        subject: "Parking",
        shown: 12,
        didntKnow: 11,
        wrongPick: wrongTexts[0],
        pickedBy: 11,
        asked: true,
        contradicts: 1,
      },
    ]);
    let page1 = await x.view();
    assert.match(
      page1,
      /There's a new question about parking\. 11 of 12 guests missed the old one\.[\s\S]+Nobody has answered the new one yet/,
    );
    assert.match(await x.view("/manager/quizzes"), /Nobody has answered the new questions yet/);
    await x.guests(1, 3);
    assert.match(
      await x.view("/manager/quizzes"),
      /Only 3 guests have answered these so far. New ones would rest on very little/,
    );
    page1 = await x.view();
    assert.match(page1, /So far, 1 of 3 missed the new one\./);
    assert.match(page1, /1 of 3 missed the new question\. With the old one it was 11 of 12\./);
    assert(!page1.includes("Fewer guests miss the new question"));
    await x.guests(0, 9);
    page1 = await x.view();
    assert.match(page1, /So far, 1 of 12 missed the new one\./);
    assert.match(page1, /Fewer guests miss the new question/);
    // It got better, so the next quiz has nothing to ask again, although 12 of 24 is what the whole history says.
    await x.make();
    assert.deepEqual(x.asked.at(-1)!.again, []);
    assert.equal((await x.store.currentQuiz(house)).generation!.strategy, "by risk");
  } finally {
    await x.store.close();
  }
});

test("a rule guests still miss after the new question is said to be unclear on the page, and only the newer answers count", async () => {
  const x = await setup();
  try {
    await x.guests(10, 10);
    await x.make();
    await x.guests(9, 10, 1);
    assert.match(await x.view(), /Guests miss this however we ask/);
    x.write = () =>
      written().map((q) => (q.rule === parking.ruleId ? { ...q, question: "A third side of parking?" } : q));
    await x.make();
    const [item] = x.asked.at(-1)!.again;
    assert.equal(item.shared_wrong_answer?.text, wrongTexts[1]);
    assert.equal(item.earlier_questions.length, 2);
    const { shown, didntKnow } = (await x.store.currentQuiz(house)).generation!.learned![0];
    assert.deepEqual([didntKnow, shown], [9, 10]);
  } finally {
    await x.store.close();
  }
});

test("below the limits nothing is learned and the writer gets the same request as ever", async () => {
  const x = await setup();
  try {
    await x.guests(6, 9);
    assert(!(await x.view("/manager/quizzes")).includes("what most guests missed"));
    await x.guests(0, 3);
    assert(!(await x.view("/manager/quizzes")).includes("what most guests missed"));
    await x.make();
    assert.deepEqual(
      x.asked.map((a) => a.again),
      [[]],
    );
    assert.deepEqual((await x.store.currentQuiz(house)).generation!.learned, []);
    assert.equal(writerTask("page", 10, [], [], [], []), writerTask("page", 10));
    const again = [
      {
        rule: "parking",
        sentences: ["Book a spot."],
        guests_asked: 12,
        guests_who_missed_it: 11,
        shared_wrong_answer: { text: "It is free", picked_by: 11 },
        earlier_questions: ["Where?"],
      },
    ];
    assert(writerTask("page", 10, [], [], [], again).startsWith(writerTask("page", 10)));
    assert(writerTask("page", 10, [], [], [], again).includes(JSON.stringify(again)));
  } finally {
    await x.store.close();
  }
});

test("a failed optional learning round keeps the nine questions already checked", async () => {
  const x = await setup(),
    gym = recorded.questions.find((q) => q.id === "gym")!;
  try {
    await x.guests(12, 12, 0, gym.ruleId);
    x.refuse = gym.prompt;
    x.write = () => {
      if (x.asked.length > 1) throw new Error("Writer disconnected");
      return written();
    };
    const result = await x.make();
    assert.equal(result.status, "active");
    assert.equal(result.report.accepted, 9);
    assert(result.report.warnings?.some((w) => w.includes("extra round")));
  } finally {
    await x.store.close();
  }
});

test("an optional learning round has a shorter deadline and leaves time to activate checked questions", async () => {
  const x = await setup(),
    gym = recorded.questions.find((q) => q.id === "gym")!;
  const prior = {
    totalTimeoutMs: config.generation.totalTimeoutMs,
    refillTimeoutMs: config.generation.refillTimeoutMs,
    activationReserveMs: config.generation.activationReserveMs,
  };
  try {
    await x.guests(12, 12, 0, gym.ruleId);
    x.refuse = gym.prompt;
    config.generation.totalTimeoutMs = 2000;
    config.generation.refillTimeoutMs = 20;
    config.generation.activationReserveMs = 100;
    const write = x.store.generation!.clients.write;
    x.store.generation!.clients.write = async (...args) => (x.asked.length ? new Promise(() => {}) : write(...args));
    const result = await x.make();
    assert.equal(result.status, "active");
    assert.equal(result.report.accepted, 9);
    assert(result.report.warnings?.some((w) => w.includes("extra round")));
  } finally {
    Object.assign(config.generation, prior);
    await x.store.close();
  }
});

test("a rule that cannot be asked again gets one more try, and then the manager reads so; nothing unchecked gets in", async () => {
  const x = await setup();
  try {
    // Another question about parking passes, so the building still gets everything it wants asked.
    const usual = x.write;
    x.write = () => [...usual(), { ...van, rule: "van-height" }];
    await x.guests(12, 12);
    x.refuse = otherSide(written()[0]).question;
    const result = await x.make();
    assert.equal(result.status, "active");
    assert.equal(x.asked.length, 2);
    assert.equal(x.asked[1].again[0].rule, parking.ruleId + "-again-2");
    assert(!(await x.store.currentQuiz(house)).questions.some((q) => q.prompt === x.refuse));
    assert.match(await x.view(), /There's no new question about parking this time/);
    // The old question once more is still a fair question, but nothing new.
    x.write = written;
    await x.make();
    const quiz = await x.store.currentQuiz(house);
    assert(quiz.questions.some((q) => q.prompt === parking.prompt));
    assert.equal(quiz.generation!.learned![0].asked, false);
  } finally {
    await x.store.close();
  }
});

test("a slow same-belief check in the first round cannot discard ten checked questions", async () => {
  const x = await setup(),
    prior = {
      totalTimeoutMs: config.generation.totalTimeoutMs,
      activationReserveMs: config.generation.activationReserveMs,
    };
  try {
    await x.guests(12, 12);
    const relation = x.store.generation!.clients.relation;
    x.store.generation!.clients.relation = (page, ...rest) =>
      page === readRules(house) ? relation(page, ...rest) : new Promise(() => {});
    config.generation.totalTimeoutMs = 1500;
    config.generation.activationReserveMs = 100;
    const result = await x.make();
    assert.equal(result.status, "active");
    assert.equal(result.report.accepted, 10);
    assert(result.report.warnings?.some((w) => w.includes("Kept 10 checked")));
    assert.equal(result.report.learned![0].asked, false);
  } finally {
    Object.assign(config.generation, prior);
    await x.store.close();
  }
});

test("answers under an older rules page teach nothing", async () => {
  const x = await setup();
  try {
    await x.guests(12, 12);
    x.setPage(readRules(house) + "\nThe lobby has a new sofa.");
    x.later(config.rulesMemorySeconds);
    const page = await x.view("/manager/quizzes");
    assert.match(page, /The house rules have changed, so new guests get the house rules instead of questions/);
    assert(!page.includes("what most guests missed"));
    await x.make();
    assert.deepEqual(x.asked[0].again, []);
  } finally {
    await x.store.close();
  }
});

test("at most three rules, the most missed first, and never in place of a required topic", () => {
  const row = (id: string, didntKnow: number) => ({
    ruleId: id,
    quotes: ["Parking"],
    section: "",
    shown: 20,
    didntKnow,
    picks: {},
    again: null,
  });
  const missed = missedRules([row("a", 16), row("b", 20), row("c", 15), row("d", 18), row("e", 17)]);
  assert.deepEqual(
    missed.map((m) => m.ruleId),
    ["b", "d", "e"],
  );
  assert.equal(missed.length, config.generation.learnRules);
  const all = recorded.questions as Quiz["questions"],
    mustAsk = ["parking", "noise", "check-in", "deposits"],
    plain = chooseCandidates(all, config.minQuestions, true, [], mustAsk),
    topics = (list: typeof all) => mustAsk.filter((topic) => list.some((q) => q.topics?.includes(topic)));
  const left = all.filter((q) => !plain.includes(q)).map((q) => q.ruleId),
    chosen = chooseCandidates(all, config.minQuestions, true, left, mustAsk);
  assert.deepEqual(topics(chosen), mustAsk);
  assert.deepEqual(topics(plain), mustAsk);
  assert(chosen.some((q) => left.includes(q.ruleId)));
  assert.equal(chosen.length, config.minQuestions);
});

test("21 of 30 triggers both learning and the notice threshold, while 20 of 30 does not", () => {
  const row = (didntKnow: number) => ({
    ruleId: "parking",
    quotes: ["Book a spot."],
    section: "Parking",
    shown: 30,
    didntKnow,
    picks: {},
    again: null,
  });
  assert.equal(config.flagShare, 0.7);
  assert.equal(missedRules([row(21)]).length, 1);
  assert.equal(missedRules([row(20)]).length, 0);
});

test("eight places protect the stay, lock and car before a learned rule without cost", () => {
  const template = recorded.questions[0],
    mustAsk = config.buildings[0].mustAsk.slice(0, 4);
  const costly = Array.from({ length: 8 }, (_, i) => ({
    ...template,
    id: "severe-" + i,
    ruleId: "severe-" + i,
    topics: i < 4 ? [mustAsk[i]] : ["other"],
    consequences: ["losing-stay", "lockout", "towing"][i % 3] ? [["losing-stay", "lockout", "towing"][i % 3]] : [],
  }));
  const learned = { ...template, id: "learned", ruleId: "learned", topics: ["other"], consequences: ["none"] };
  const chosen = chooseCandidates([learned, ...costly], 8, true, ["learned"], mustAsk);
  assert.equal(chosen.length, 8);
  assert(chosen.every((q) => q.ruleId !== "learned"));
  for (const topic of mustAsk) assert(chosen.some((q) => q.topics?.includes(topic)));
});

// From a run with the real writer, 29 Dec 2026: the old question had two right answers, height and booking. Guests believed they could park first and pay later.
const live = (JSON.parse(readFileSync("fixtures/recorded-live-0.2.0.json", "utf8")) as Quiz[]).find(
    (q) => q.buildingId === house,
  )!,
  old = live.questions.find((q) => q.ruleId === "garage-booking")!;
const belief = "You park first and pay $18 per night at check-out";
const ask = (
  rule: string,
  question: string,
  sentences: string[],
  options: [string, string, boolean?][],
): Candidate => ({
  rule,
  section: "Parking",
  applies: "If you are coming by car",
  everyone: false,
  topics: ["parking"],
  pick: "several",
  consequences: ["money"],
  sentences,
  question,
  options: options.map(([text, quote, right = false]) => ({ text, quote, right })),
});
const van = ask(
  "garage-booking",
  "You're driving a van that is 2.2 m (about 7 ft 3 in) tall. What about the building's garage?",
  ["Vehicles taller than **2.0 m** do not fit in the garage."],
  [
    ["Your van fits if you reserve a spot ahead of time", "Vehicles taller than 2.0 m do not fit in the garage"],
    ["Your van is too tall, so you need another place", "Vehicles taller than 2.0 m do not fit in the garage", true],
    ["You can pull in unannounced and settle the nightly rate later", "A spot must be booked in advance"],
    ["You have a spot there as part of your stay", "it is not included in the reservation"],
  ],
);
const empty = ask(
  "unbooked-car-towing",
  "You arrive late, haven't booked parking, and see an empty garage spot. What happens if you leave your car there?",
  ["A car parked in the garage without a booking is towed at the owner's expense."],
  [
    ["Your car is towed, and you pay for it", "towed at the owner's expense", true],
    ["Your car is towed, but the building covers the cost", "at the owner's expense"],
    ["Your car stays, and parking is added to your bill", "A car parked in the garage without a booking is towed"],
    ["Your car can stay until someone else needs the spot", "A car parked in the garage without a booking is towed"],
  ],
);

test("a question about another part of the rule does not count as asked again: whoever holds the old belief has to get it wrong", async () => {
  // The live quiz is older than the building's list. With these three it asks about everything on it.
  const pets = asWritten(recorded.questions.filter((q) => q.ruleId === "service-animal"));
  assert(old.options.some((o) => o.text === belief && !old.correctOptionIds.includes(o.id)));
  for (const { questions, judge, asked, calls } of [
    { questions: [van], judge: "contradicts", asked: false, calls: 0 }, // free: its right answer rests on the height
    { questions: [van, empty], judge: "contradicts", asked: true, calls: 1 },
    { questions: [van, empty], judge: "says_nothing", asked: false, calls: 1 }, // the judge has the last word
  ]) {
    const store = new Store("memory://", undefined, () => new Date("2026-12-29T17:00:00Z"));
    await store.init({ loadCheckedQuizzes: async () => [live] });
    try {
      const page = readRules(house),
        source = new RuleSource(store.db, "http://127.0.0.1:8813", {
          now: store.now,
          fetcher: (async () => new Response(page, { headers: { "content-type": "text/markdown" } })) as typeof fetch,
        }),
        judged: string[][] = [],
        again: AskAgain[][] = [];
      const all = [
        ...questions,
        ...asWritten(live.questions.filter((q) => q !== old).map((q) => ({ ...q, ruleId: q.id }))),
        ...pets,
        ...visitorsAndParties(),
      ];
      const truth = (question: string, option: string) =>
        all.find((q) => question.endsWith(q.question))!.options.find((o) => o.text === option)!.right
          ? "supports"
          : "contradicts";
      const clients: AiClients = {
        ready: () => true,
        async write(_p, count, covered, _m, _s, _r, items = []) {
          again.push(items);
          return {
            output: { questions: all.filter((q) => !covered.includes(q.rule)).slice(0, count) },
            model: "stub",
            usage,
          };
        },
        async relation(text, question, option) {
          if (text === page) return verdict(truth(question, option), relationKinds);
          judged.push([text, question, option]);
          return verdict(judge, relationKinds);
        },
        async wording() {
          return verdict("valid", wordingKinds);
        },
        async quoted(_quote, question, option) {
          return verdict(truth(question, option), relationKinds);
        },
        async about() {
          return verdict("arrange", aboutKinds);
        },
      };
      store.rulesReader = (id) => source.recent(id);
      const generation = new QuizGeneration(
        new GenerationStore(store.db, store.now),
        source,
        clients,
        store.now,
        (id) => store.manager(id, { includeDemo: false }),
      );
      for (let i = 0; i < 12; i++) {
        const a = await store.createArrival({ buildingId: house, guestName: "Guest", arrivalDate: "2026-12-30" }),
          s = await store.start(a.token);
        const saved = await store.save(
          a.token,
          s.id,
          0,
          Object.fromEntries(
            live.questions.map((q) => [
              q.id,
              {
                unsure: false,
                optionIds: q === old && i < 11 ? [q.options.find((o) => o.text === belief)!.id] : q.correctOptionIds,
              },
            ]),
          ),
        );
        await store.submit(a.token, s.id, saved.revision);
      }
      const result = await generation.make(house);
      assert.equal(result.status, "active");
      // The writer reads only the sentence that disproves the belief, not the one about the height.
      assert.deepEqual(
        again[0].map((a) => a.sentences),
        [["A car parked in the garage without a booking is towed at the owner's expense."]],
      );
      assert.equal(result.report.learned![0].asked, asked);
      assert.equal(judged.length, calls);
      if (calls)
        assert.deepEqual(judged[0], [
          `Question: ${empty.question} Answer: Your car is towed, and you pay for it`,
          old.prompt,
          belief,
        ]);
      const quiz = await store.currentQuiz(house),
        named = (prompt: string) => result.report.checked!.find((c) => c.question.prompt === prompt)?.question.ruleId;
      if (asked) {
        assert.equal(named(empty.question), "garage-booking");
        assert(quiz.questions.some((q) => q.prompt === empty.question));
        assert(named(van.question));
        assert.notEqual(named(van.question), "garage-booking");
      }
      assert.equal(new Set(quiz.questions.map((q) => q.ruleId)).size, quiz.questions.length);
    } finally {
      await store.close();
    }
  }
});

test("one slip is no belief: the writer hears of a wrong answer only if five guests share it and they are half of those who missed the rule", () => {
  assert.equal(sharedBelief({ "It is free": 1 }, 9), null);
  assert.equal(sharedBelief({ "It is free": 4 }, 4), null);
  assert.equal(sharedBelief({ "It is free": 5, "Any spot": 3 }, 11), null);
  assert.deepEqual(sharedBelief({ "It is free": 5, "Any spot": 3 }, 10), { text: "It is free", pickedBy: 5 });
  assert.equal(sharedBelief({}, 12), null);
});

test("a rule missed for many reasons is asked again without inventing a belief", async () => {
  const x = await setup();
  try {
    await x.guests(4, 4, 0);
    await x.guests(4, 4, 1);
    await x.guests(0, 2);
    await x.make();
    const [item] = x.asked[0].again;
    assert.equal(item.shared_wrong_answer, null);
    assert.deepEqual([item.guests_asked, item.guests_who_missed_it], [10, 8]);
    assert(item.sentences.length);
    assert.match(
      writerTask("page", 5, [], [], [], [item]),
      /Where it is null, guests missed the rule for different reasons/,
    );
  } finally {
    await x.store.close();
  }
});

test("the question written because of an old mistake goes before another one about the same rule, in the first round and in the second", async () => {
  for (const round of [0, 1]) {
    const x = await setup();
    try {
      await x.guests(12, 12);
      const usual = x.write,
        relation = x.store.generation!.clients.relation,
        first = otherSide(written().find((q) => q.rule === parking.ruleId)!).question,
        better = "You have a car and no plan for it yet. What should you know?";
      // The usual question about parking passes every check, but its answer doesn't contradict what guests believe.
      x.store.generation!.clients.relation = (page, ...rest) =>
        page.includes(first) ? Promise.resolve(verdict("says_nothing", relationKinds)) : relation(page, ...rest);
      x.write = () => [
        ...usual(),
        ...(x.asked.length > round
          ? [
              {
                ...written().find((q) => q.rule === parking.ruleId)!,
                rule: x.asked.at(-1)!.again[0].rule,
                question: better,
              },
            ]
          : []),
      ];
      const result = await x.make(),
        quiz = await x.store.currentQuiz(house);
      assert.equal(result.status, "active");
      assert.equal(x.asked.length, round + 1);
      assert.equal(result.report.learned![0].asked, true);
      assert.equal(quiz.questions.find((q) => q.ruleId === parking.ruleId)!.prompt, better);
      assert.equal(result.report.accepted, 10);
      assert(!quiz.questions.some((q) => q.prompt === first));
      assert(result.report.rejections.some((r) => r.code === "same_rule" && r.rule === parking.ruleId));
    } finally {
      await x.store.close();
    }
  }
});

test("sample guests teach the app nothing when it runs for real", async () => {
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T17:00:00Z"));
  await store.init();
  try {
    enableLive(store, "http://127.0.0.1:8813", {});
    store.rulesReader = undefined;
    for (const demoDays of [undefined, 1]) {
      const a = await store.createArrival(
          { buildingId: house, guestName: "Guest", arrivalDate: "2026-12-30" },
          undefined,
          demoDays,
        ),
        s = await store.start(a.token);
      await store.submit(a.token, s.id, s.revision, true);
    }
    const counts = await store.generation!.counts!(house);
    assert.equal(counts.firstAttempts, 1);
    assert.equal(counts.demoCount, 0);
  } finally {
    await store.close();
  }
});

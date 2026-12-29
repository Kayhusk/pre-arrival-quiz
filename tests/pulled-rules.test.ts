import { recordedQuizzes, readRules } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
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
import type { Candidate } from "../src/generation-request.ts";
import { toQuestion } from "../src/generation-question.ts";
import { QuizGeneration } from "../src/generation.ts";
import { pulledRules, takenOut } from "../src/pulled-rules.ts";

import { RuleSource } from "../src/rule-source.ts";

import { logTo } from "../src/run-log.ts";
import { withdraw } from "../src/withdraw.ts";

logTo(() => {});
const house = "harbor-lofts",
  clock = () => new Date("2026-12-29T17:00:00Z"),
  usage = { inputTokens: 1, outputTokens: 1, costUsd: 0.001, costKind: "reported" as const };
const written = (): Candidate[] => [
  ...asWritten(recordedQuizzes().find((q) => q.buildingId === house)!.questions),
  ...visitorsAndParties(),
];

test("a question that was taken out stays out however it is worded, costs no check, and comes back once its rule was rewritten", async () => {
  const store = new Store("memory://", undefined, clock);
  await store.init();
  try {
    let page = readRules(house),
      questions = written();
    const told: string[][] = [],
      judged: string[] = [];
    const source = new RuleSource(store.db, "http://127.0.0.1:8813", {
      now: clock,
      fetcher: (async () => new Response(page, { headers: { "content-type": "text/markdown" } })) as typeof fetch,
    });
    const right = (option: string) => questions.some((q) => q.options.some((o) => o.right && o.text === option));
    const generation = new QuizGeneration(
      new GenerationStore(store.db, clock),
      source,
      {
        ready: () => true,
        // This writer doesn't listen. Code has to hold without its help.
        async write(_page, count, covered) {
          told.push(covered);
          return {
            output: {
              questions: questions
                .filter((q) => !covered.includes(q.rule) || q.rule.startsWith("again-"))
                .slice(0, count),
            },
            model: "stand-in",
            usage,
          };
        },
        async relation(_page, question, option) {
          judged.push(question);
          return verdict(right(option) ? "supports" : "contradicts", relationKinds);
        },
        async quoted(_quote, _question, option) {
          return verdict(right(option) ? "supports" : "contradicts", relationKinds);
        },
        async wording() {
          return verdict("valid", wordingKinds);
        },
        async about() {
          return verdict("arrange", aboutKinds);
        },
      },
      clock,
    );
    store.rulesReader = (id) => source.refresh(id);
    const first = await generation.make(house);
    assert.equal(first.status, "active", JSON.stringify(first.report.rejections.map((r) => r.reasons)));
    const live = await store.currentQuiz(house),
      gone = live.questions.find(
        (q) =>
          !live.questions.some(
            (o) => o !== q && o.section === q.section && o.topics?.some((t) => q.topics?.includes(t)),
          ),
      )!;
    await withdraw(
      store,
      { buildingId: house, quizId: live.id, questionId: gone.id, reason: "Nobody understands it", acknowledge: true },
      [],
    );
    assert.deepEqual(
      (await pulledRules(store.db, house)).map((p) => p.ruleId),
      [gone.ruleId],
    );

    const old = questions.find((q) => q.question === gone.prompt)!,
      again = {
        ...old,
        rule: `again-${old.rule}`,
        question: `${old.question} Think of your own stay.`,
        options: old.options.map((o) => ({ ...o, text: `${o.text} That is how it works here.` })),
      };
    questions = [again, ...questions.filter((q) => q !== old)];
    judged.length = 0;
    told.length = 0;
    const second = await generation.make(house);
    assert(told[0].includes(gone.ruleId), "the writer is told");
    assert(!judged.includes(again.question), "no check is paid for it");
    assert(second.report.rejections.some((r) => r.code === "taken_out" && r.rule === again.rule));
    for (const quiz of [await store.currentQuiz(house)])
      assert(!quiz.questions.some((q) => q.prompt === again.question || q.ruleId === gone.ruleId));

    // The same words on a page whose sentence was rewritten are a new rule.
    const pulled = await pulledRules(store.db, house),
      sentences = pulled[0].evidence.map((e) => e.sentence);
    assert(takenOut(again, page, pulled));
    const edited = {
      ...again,
      sentences: again.sentences.map((s) => `From January on: ${s}`),
      options: again.options.map((o) => ({ ...o, quote: o.quote })),
    };
    page = sentences.reduce((text, s) => text.replaceAll("**", "").replace(s, `From January on: ${s}`), page);
    assert(sentences.every((s) => page.includes(`From January on: ${s}`)));
    assert.equal(takenOut(edited, page, pulled), false);
    assert.equal(toQuestion(edited, false).prompt, again.question);
  } finally {
    await store.close();
  }
});

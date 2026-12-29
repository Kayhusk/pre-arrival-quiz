import { recordedQuizzes } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { questionScore, scoreQuiz, normalizeAnswer } from "../src/scoring.ts";
import { guestQuiz, normalizeQuote, validateQuiz } from "../src/quizzes.ts";
import type { Answer } from "../src/model.ts";

test("all 16 pick combinations for every recorded question match an independent score table", () => {
  let checked = 0;
  const table = [
    [0, 0, 0],
    [2, 0, 0],
    [4, 2, 0],
  ];
  for (const quiz of recordedQuizzes())
    for (const question of quiz.questions)
      for (let mask = 0; mask < 16; mask++) {
        const ids = question.options.filter((_, i) => mask & (1 << i)).map((o) => o.id);
        const answer = normalizeAnswer(question, { optionIds: ids, unsure: false });
        const right = ids.filter((id) => question.correctOptionIds.includes(id)).length;
        const wrong = ids.length - right;
        const expected =
          question.correctOptionIds.length === 1 ? (right === 1 && wrong === 0 ? 4 : 0) : table[right][wrong];
        assert.equal(questionScore(question, answer), expected, `${quiz.buildingId}/${question.id} mask ${mask}`);
        assert.equal(
          questionScore(question, normalizeAnswer(question, { optionIds: ids, unsure: true })),
          expected,
          "somebody who picks after all has picked",
        );
        checked++;
      }
  assert.equal(checked, 256);
});

test("the weighted example is 62/21, not an arithmetic mean or a percentage", () => {
  const quiz = structuredClone(recordedQuizzes()[0]);
  const gym = quiz.questions.find((q) => q.id === "gym")!;
  quiz.questions = [gym, { ...gym, id: "second" }];
  quiz.weights = [1, 1.1];
  const full: Answer = { optionIds: gym.correctOptionIds, unsure: false, leftOpen: false };
  const half: Answer = { optionIds: [gym.correctOptionIds[0]], unsure: false, leftOpen: false };
  const result = scoreQuiz(quiz, { gym: full, second: half });
  assert.equal(result.weightedTotal, 6.2);
  assert.equal(result.weightTotal, 2.1);
  assert(Math.abs(result.finalScore - 62 / 21) < 1e-12);
});

test('a pick counts even beside "not sure", a question for one takes one, blank is distinct, foreign or duplicate options are rejected', () => {
  const q = recordedQuizzes()[0].questions[0];
  assert.deepEqual(normalizeAnswer(q, { optionIds: ["a"], unsure: true }), {
    optionIds: ["a"],
    unsure: false,
    leftOpen: false,
  });
  assert.deepEqual(normalizeAnswer(q, { optionIds: [], unsure: true }), {
    optionIds: [],
    unsure: true,
    leftOpen: false,
  });
  assert.throws(() => normalizeAnswer({ ...q, pick: "one" }, { optionIds: ["a", "b"], unsure: false }));
  assert.deepEqual(normalizeAnswer(q, { optionIds: [], unsure: false }), {
    optionIds: [],
    unsure: false,
    leftOpen: true,
  });
  assert.throws(() => normalizeAnswer(q, { optionIds: ["f"], unsure: false }));
  assert.throws(() => normalizeAnswer(q, { optionIds: ["a", "a"], unsure: false }));
  assert.throws(() => normalizeAnswer(q, { optionIds: ["a"], unsure: "false" }));
});

test("recorded questions and every option cite the supplied source; no answers leak before submission", () => {
  for (const quiz of recordedQuizzes()) {
    validateQuiz(quiz);
    assert.equal(quiz.weights[0], 1);
    for (let i = 1; i < quiz.weights.length; i++) assert.equal(quiz.weights[i], 1.1 ** i);
    for (const question of quiz.questions)
      for (const option of question.options)
        assert(normalizeQuote(quiz.rulesText).includes(normalizeQuote(option.quote)));
    const publicQuiz = JSON.stringify(guestQuiz(quiz));
    assert(!publicQuiz.includes("correctOptionIds"));
    assert(!publicQuiz.includes("beforeArrival"));
    assert(!publicQuiz.includes('"quote"'));
  }
});

test("known traps preserve the actual roles, conditions and per-option evidence", () => {
  const [harbor, pine] = recordedQuizzes();
  const gym = harbor.questions.find((q) => q.id === "gym")!;
  const rightGym = gym.options.filter((o) => gym.correctOptionIds.includes(o.id)).map((o) => o.text);
  assert(rightGym.includes("It opens at 6:00 AM"));
  assert(rightGym.includes("It closes at 11:00 PM"));
  assert(!rightGym.some((t) => t.includes("10:00 PM")));
  const late = pine.questions.find((q) => q.id === "late-check-out")!;
  assert.equal(late.correctOptionIds.length, 1);
  assert(late.options.find((o) => o.id === late.correctOptionIds[0])!.text.includes("Friday or Saturday"));
  assert(late.options[0].quote.includes("subject to the next arrival"));
  assert(late.options[2].quote.includes("not available Sunday to Thursday"));
  const early = harbor.questions.find((q) => q.id === "early-check-in")!;
  assert(early.options.find((o) => o.id === early.correctOptionIds[0])!.text.includes("written confirmation"));
  const code = harbor.questions.find((q) => q.id === "door-code")!;
  assert(code.options.find((o) => o.id === code.correctOptionIds[0])!.text.includes("two hours before"));
  for (const quiz of [harbor, pine])
    assert(
      new Set(quiz.questions.filter((q) => q.correctOptionIds.length === 1).map((q) => q.correctOptionIds[0])).size > 1,
    );
});

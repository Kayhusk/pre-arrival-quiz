import { requestId } from "../src/idempotency.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "./store-fixture.ts";
import { assertNotPulled, withdraw, lostTopics } from "../src/withdraw.ts";
import { config } from "../src/config.ts";

test("taking out a required question keeps started quizzes, warns, retries once, and stops at the minimum", async () => {
  const buildingId = "harbor-lofts";
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T16:00:00Z"));
  await store.init();
  try {
    const guest = () => store.createArrival({ buildingId, guestName: "Example", arrivalDate: "2026-12-30" });
    const prior = await guest(),
      later = await guest();
    const old = await store.start(prior.token);
    const first = await store.currentQuiz(buildingId);
    const required = ["parking"];
    const q = first.questions.find((q) => lostTopics(first, q, required).length)!;
    assert(q);
    const input = { buildingId, quizId: first.id, questionId: q.id, reason: "Ambiguous wording", acknowledge: true };
    await assert.rejects(withdraw(store, { ...input, reason: "  " }, required), /why/);
    await assert.rejects(withdraw(store, { ...input, acknowledge: false }, required), /required topic/);
    const key = requestId();
    const [one, two] = await Promise.all([
      withdraw(store, input, required, key),
      withdraw(store, input, required, key),
    ]);
    await assert.rejects(withdraw(store, { ...input, reason: "other" }, required, key), /already used/);
    assert.equal(one.id, two.id);
    assert.equal(one.questions.length, first.questions.length - 1);
    assert.deepEqual(
      one.weights,
      one.questions.map((_, i) => config.weightRatio ** i),
    );
    assert.equal((await store.start(prior.token)).quizId, old.quizId);
    assert.equal((await store.start(later.token)).quizId, one.id);
    assert.deepEqual((await store.quiz(old.quizId)).questions, first.questions);
    await assert.rejects(withdraw(store, { ...input, questionId: one.questions[0].id }, required), /changed/);
    await assert.rejects(
      assertNotPulled(store.db, {
        ...first,
        questions: [{ ...q, id: "reordered", options: [...q.options].reverse() }],
      }),
      /repeats/,
    );
    await assertNotPulled(store.db, one);
    let current = one;
    while (current.questions.length > config.minQuestions)
      current = await withdraw(store, { ...input, quizId: current.id, questionId: current.questions[0].id }, required);
    await assert.rejects(
      withdraw(store, { ...input, quizId: current.id, questionId: current.questions[0].id }, required),
      /at least/,
    );
  } finally {
    await store.close();
  }
});

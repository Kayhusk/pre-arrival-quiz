import { recordedQuizzes, readRules } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { config, checkedSettings, quizSettings } from "../src/config.ts";
import { chooseCandidates } from "../src/selection.ts";

import { scoreQuiz } from "../src/scoring.ts";
import { hostedOrigins, requestOrigin } from "../src/origins.ts";
import { retryingApplication } from "../src/retry.ts";

test("candidate selection covers present required topics and chooses costly rules ahead of extras", () => {
  const base = recordedQuizzes()[0].questions[0];
  const extras = Array.from({ length: 6 }, (_, i) => ({ ...base, id: `extra-${i}`, topics: [], consequences: [] }));
  const important = config.buildings[0].mustAsk.map((topic, i) => ({
    ...base,
    id: topic,
    topics: [topic],
    consequences: i === 0 ? ["towing"] : [],
  }));
  const cost = { ...base, id: "cost", topics: [], consequences: ["money"] };
  const selected = chooseCandidates([...extras, ...important, cost], 8);
  assert.deepEqual(new Set(selected.map((q) => q.id)), new Set([...config.buildings[0].mustAsk, "cost"]));
  assert.throws(() => chooseCandidates(important, config.buildings[0].mustAsk.length - 1), /cannot cover/);
});

test("settings reject invalid limits; deployment settings do not change a quiz snapshot", () => {
  assert.throws(() => checkedSettings({ ...config, maxQuestions: 0 }), /contract/);
  assert.throws(() => checkedSettings({ ...config, maxQuestions: 6.5 }), /contract/);
  assert.throws(() => checkedSettings({ ...config, selection: null }), /selection/);
  assert.deepEqual(quizSettings({ ...config, port: 9999, host: "elsewhere" }), quizSettings());
  const quiz = structuredClone(recordedQuizzes()[0]);
  quiz.settingsSnapshot = { ...quiz.settingsSnapshot, maxPoints: 8 };
  const answers = Object.fromEntries(
    quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false, leftOpen: false }]),
  );
  assert.equal(scoreQuiz(quiz, answers).finalScore, 8);
});

test("only exact platform hosts are accepted, including changing preview addresses", () => {
  const allowed = hostedOrigins({
    VERCEL_URL: "demo-123.vercel.app",
    VERCEL_BRANCH_URL: "demo-git-test.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "demo.vercel.app",
  });
  assert.equal(requestOrigin("demo-123.vercel.app", allowed), "https://demo-123.vercel.app");
  assert.equal(requestOrigin("demo-git-test.vercel.app", allowed), "https://demo-git-test.vercel.app");
  assert.equal(requestOrigin("evil.example", allowed), undefined);
  assert.equal(requestOrigin("demo.vercel.app.evil.example", allowed), undefined);
  assert.deepEqual(hostedOrigins({ APP_ORIGIN: "https://custom.example", VERCEL_URL: "unused.vercel.app" }), [
    "https://custom.example",
  ]);
  assert.throws(() => hostedOrigins({ VERCEL_URL: "bad.example/path" }));
});

test("failed startup can recover on a later request and concurrent requests share success", async () => {
  let calls = 0;
  const ready = retryingApplication(async () => {
    if (++calls === 1) throw new Error("temporary failure");
    return "connected";
  });
  await assert.rejects(ready, /temporary/);
  assert.deepEqual(await Promise.all([ready(), ready(), ready()]), ["connected", "connected", "connected"]);
  assert.equal(calls, 2);
});

test("a changed quoted source isolates only that building during recorded loading", () => {
  const quizzes = recordedQuizzes((id) =>
    id === "harbor-lofts" ? readRules(id).replace("10:00 PM", "11:00 PM") : readRules(id),
  );
  assert.deepEqual(
    quizzes.map((q) => q.buildingId),
    ["pine-court"],
  );
});

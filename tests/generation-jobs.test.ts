import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { LiveStore as Store } from "./store-fixture.ts";
import { GenerationStore, type Draft } from "../src/generation-store.ts";
import { startGeneration, promoteGeneration } from "../src/generation-jobs.ts";
import type { QuizGeneration } from "../src/generation.ts";
import { knownRules, matchRules } from "../src/rule-registry.ts";
import { RuleSource } from "../src/rule-source.ts";
import { logTo } from "../src/run-log.ts";
import { QuizGeneration as Engine } from "../src/generation.ts";
import type { AiClients, ChoiceReply } from "../src/ai-clients.ts";
import { generationPanel } from "../src/generation-view.ts";

async function setup() {
  const now = () => new Date("2026-12-29T17:00:00Z"),
    store = new Store("memory://", undefined, now);
  await store.init();
  const jobs = new GenerationStore(store.db, now),
    current = await store.currentQuiz("harbor-lofts");
  let page = current.rulesText;
  const source = new RuleSource(store.db, "http://127.0.0.1:8813", {
    now,
    fetcher: async () => new Response(page, { headers: { "content-type": "text/markdown" } }),
  });
  await source.refresh(current.buildingId);
  const known = await knownRules(store.db, current.buildingId, [current]),
    matched = matchRules(current.questions, current.rulesText, known);
  const draft: Draft = {
    quiz: { ...current, id: "job-" + randomUUID(), questions: matched.questions },
    known,
    matches: matched.matches,
    missing: ["pets"],
  };
  return {
    store,
    jobs,
    current,
    source,
    draft,
    setPage: (s: string) => {
      page = s;
    },
  };
}

test("held questions never become current until explicitly used, and are applied exactly once with their registry", async () => {
  const x = await setup();
  try {
    const registryBefore = (await x.store.db.query("SELECT * FROM building_rules ORDER BY building_id,id")).rows;
    const id = await x.jobs.reserve(x.current.buildingId);
    await x.jobs.hold(id, { missingTopics: x.draft.missing }, x.draft);
    assert.equal((await x.jobs.latest(x.current.buildingId))!.status, "pending");
    assert.equal((await x.store.currentQuiz(x.current.buildingId)).id, x.current.id);
    assert.deepEqual(
      (await x.store.db.query("SELECT * FROM building_rules ORDER BY building_id,id")).rows,
      registryBefore,
    );
    const g = { jobs: x.jobs, source: x.source } as QuizGeneration,
      identity = { key: randomUUID(), role: "manager", path: "/manager/use" };
    const [one, two] = await Promise.all([
      promoteGeneration(g, x.current.buildingId, id, identity),
      promoteGeneration(g, x.current.buildingId, id, identity),
    ]);
    assert.equal(one!.status, "active");
    assert.deepEqual(one, two);
    assert.equal((await x.store.currentQuiz(x.current.buildingId)).id, x.draft.quiz.id);
    assert((await x.store.db.query("SELECT id FROM building_rules")).rows.length >= x.draft.quiz.questions.length);
    await assert.rejects(x.jobs.useDraft(id), /no longer waiting/);
    assert.equal((await x.store.db.query<{ used: number }>("SELECT used FROM generation_budgets")).rows[0].used, 1);
  } finally {
    await x.store.close();
  }
});

test("a held form cannot replace a changed current version, changed source or a newer run", async () => {
  for (const change of ["source", "current", "run"] as const) {
    const x = await setup();
    try {
      const id = await x.jobs.reserve(x.current.buildingId);
      await x.jobs.hold(id, {}, x.draft);
      if (change === "source") {
        x.setPage(x.current.rulesText + "\nA changed rule.");
        await x.source.refresh(x.current.buildingId);
      }
      if (change === "current") {
        const other = { ...x.current, id: "other-" + randomUUID() };
        await x.store.db.query("INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4)", [
          other.id,
          other.buildingId,
          other.rulesHash,
          JSON.stringify(other),
        ]);
        await x.store.db.query("UPDATE current_quizzes SET quiz_id=$2 WHERE building_id=$1", [
          other.buildingId,
          other.id,
        ]);
      }
      if (change === "run") await x.jobs.reserve(x.current.buildingId);
      await assert.rejects(x.jobs.useDraft(id));
      assert.notEqual((await x.store.currentQuiz(x.current.buildingId)).id, x.draft.quiz.id);
      assert.equal(
        (await x.store.db.query("SELECT id FROM quiz_versions WHERE id=$1", [x.draft.quiz.id])).rows.length,
        0,
      );
    } finally {
      await x.store.close();
    }
  }
});

test("upgraded runs use their original start time before the sequence assigned during migration", async () => {
  const x = await setup();
  try {
    const id = await x.jobs.reserve(x.current.buildingId);
    await x.jobs.hold(id, {}, x.draft);
    await x.store.db.query("INSERT INTO generation_runs(id,building_id,started_at,status) VALUES ($1,$2,$3,'failed')", [
      randomUUID(),
      x.current.buildingId,
      "2026-12-28T17:00:00Z",
    ]);
    assert.equal((await x.jobs.latest(x.current.buildingId))!.id, id);
    await x.jobs.useDraft(id);
    assert.equal((await x.store.currentQuiz(x.current.buildingId)).id, x.draft.quiz.id);
  } finally {
    await x.store.close();
  }
});

test("concurrent starts return before work ends, spend once and keep one result after completion", async () => {
  const x = await setup();
  let calls = 0,
    release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const kept: Promise<unknown>[] = [],
    identity = { key: randomUUID(), role: "manager", path: "/manager/quizzes" };
  const g = {
    jobs: x.jobs,
    source: x.source,
    ready: () => true,
    unavailableReason: () => "",
    make: async (_building: string, id: string) => {
      calls++;
      await gate;
      await x.jobs.finish(id, {}, x.draft.quiz, x.draft);
    },
  } as unknown as QuizGeneration;
  try {
    const [first, second] = await Promise.all([
      startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p)),
      startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p)),
    ]);
    assert.equal(first.id, second.id);
    assert.equal(first.status, "running");
    assert.equal(calls, 1);
    assert.equal(kept.length, 1);
    assert.equal((await x.store.db.query<{ used: number }>("SELECT used FROM generation_budgets")).rows[0].used, 1);
    release();
    await kept[0];
    const again = await startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p));
    assert.equal(again.status, "active");
    assert.equal(calls, 1);
    await assert.rejects(startGeneration(g, "pine-court", identity), /already used/);
    await assert.rejects(startGeneration(g, x.current.buildingId, { ...identity, role: "desk" }), /already used/);
  } finally {
    release();
    await Promise.allSettled(kept);
    await x.store.close();
  }
});

test("a failed background run remains a failure on repeat and never spends twice", async () => {
  const x = await setup(),
    kept: Promise<unknown>[] = [],
    quiet = logTo(() => {});
  let calls = 0;
  const g = {
    jobs: x.jobs,
    ready: () => true,
    unavailableReason: () => "",
    make: async () => {
      calls++;
      throw new Error("Stand-in failure");
    },
  } as unknown as QuizGeneration;
  try {
    const identity = { key: randomUUID(), role: "manager", path: "/manager/quizzes" };
    const run = await startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p));
    await Promise.all(kept);
    assert.equal((await x.jobs.get(run.id))!.status, "failed");
    const again = await startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p));
    assert.equal(again.status, "failed");
    assert.equal(calls, 1);
    assert.equal((await x.store.currentQuiz(x.current.buildingId)).id, x.current.id);
  } finally {
    quiet();
    await x.store.close();
  }
});

test("the quiz request key binds the full API body, including fields the job does not use", async () => {
  const x = await setup(),
    kept: Promise<unknown>[] = [];
  const g = {
    jobs: x.jobs,
    ready: () => true,
    unavailableReason: () => "",
    make: async (_b: string, id: string) => x.jobs.finish(id, {}),
  } as unknown as QuizGeneration;
  const identity = { key: randomUUID(), role: "manager", path: "/api/buildings/harbor-lofts/quizzes" };
  try {
    await startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p), { note: "one" });
    await assert.rejects(
      startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p), { note: "two" }),
      /already used/,
    );
  } finally {
    await Promise.allSettled(kept);
    await x.store.close();
  }
});

test("a request refused by the daily limit stays refused the next day without a run or a charge", async () => {
  const x = await setup(),
    kept: Promise<unknown>[] = [];
  let calls = 0;
  const g = {
    jobs: x.jobs,
    ready: () => true,
    unavailableReason: () => "",
    make: async (_b: string, id: string) => {
      calls++;
      await x.jobs.finish(id, {});
    },
  } as unknown as QuizGeneration;
  const identity = { key: randomUUID(), role: "manager", path: "/manager/quizzes" };
  try {
    await x.store.db.query("INSERT INTO generation_budgets(building_id,day,used) VALUES ($1,$2,$3)", [
      x.current.buildingId,
      "2026-12-29",
      999,
    ]);
    await assert.rejects(
      startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p)),
      { code: "generation_limit" },
    );
    assert.equal((await x.store.db.query("SELECT id FROM generation_runs")).rows.length, 0);
    assert.equal((await x.store.db.query("SELECT run_id FROM generation_locks")).rows.length, 0);
    x.jobs.now = () => new Date("2026-12-30T17:00:00Z");
    await assert.rejects(
      startGeneration(g, x.current.buildingId, identity, (p) => kept.push(p)),
      { code: "generation_limit" },
    );
    assert.equal(calls, 0);
    assert.equal(kept.length, 0);
    const fresh = await startGeneration(g, x.current.buildingId, { ...identity, key: randomUUID() }, (p) =>
      kept.push(p),
    );
    assert(fresh.id);
    await Promise.all(kept);
    assert.equal(calls, 1);
    assert.equal(
      (await x.store.db.query<{ used: number }>("SELECT used FROM generation_budgets WHERE day='2026-12-30'")).rows[0]
        .used,
      1,
    );
  } finally {
    await Promise.allSettled(kept);
    await x.store.close();
  }
});

test("changed held questions lose their use button, but an unreadable source keeps the draft for another press", async () => {
  for (const change of ["changed", "unreadable"] as const) {
    const x = await setup();
    try {
      const id = await x.jobs.reserve(x.current.buildingId);
      await x.jobs.hold(id, {}, x.draft);
      if (change === "changed") x.setPage(x.current.rulesText + "\nAn altered rule.");
      else x.source.fetcher = async () => new Response("unavailable", { status: 503 });
      const g = { jobs: x.jobs, source: x.source } as QuizGeneration;
      await assert.rejects(
        promoteGeneration(g, x.current.buildingId, id, { key: randomUUID(), role: "manager", path: "/manager/use" }),
        { code: change === "changed" ? "rules_changed" : "rules_unreachable" },
      );
      const run = (await x.jobs.get(id))!;
      assert.equal(run.status, change === "changed" ? "failed" : "pending");
      const page = generationPanel(x.current.buildingId, true, x.current, run);
      assert.equal(page.includes("Use them anyway"), change === "unreadable");
      if (change === "changed") assert(page.includes("The house rules changed after these questions were written"));
      if (change === "changed") {
        assert.equal(run.report.error, "rules_changed");
        assert.equal(
          (await x.store.db.query<{ draft: unknown }>("SELECT draft FROM generation_runs WHERE id=$1", [id])).rows[0]
            .draft,
          null,
        );
      }
      assert.equal((await x.store.currentQuiz(x.current.buildingId)).id, x.current.id);
    } finally {
      await x.store.close();
    }
  }
});

test("the joined engine writes, checks and saves a complete draft with recorded candidates and stand-in services", async () => {
  const x = await setup(),
    quiet = logTo(() => {});
  try {
    const candidates = x.current.generation!.checked!.map((c) => ({ ...c.candidate, pick: "several" as const }));
    const right = new Set(candidates.flatMap((q) => q.options.filter((o) => o.right).map((o) => o.text)));
    const usage = { inputTokens: 1, outputTokens: 1, costUsd: 0, costKind: "reported" as const };
    const reply = (choice: string, kinds: string[]): ChoiceReply => ({
      choice,
      confidence: 1,
      probabilities: Object.fromEntries(kinds.map((k) => [k, Number(k === choice)])),
      model: "stand-in",
      usage,
    });
    const clients: AiClients = {
      ready: () => true,
      write: async (_page, count, covered) => ({
        output: { questions: candidates.filter((c) => !covered.includes(c.rule)).slice(0, count) },
        model: "stand-in",
        usage,
      }),
      wording: async () => reply("valid", ["valid", "invalid", "unclear"]),
      relation: async (_page, _question, option) =>
        reply(right.has(option) ? "supports" : "contradicts", ["supports", "contradicts", "says_nothing"]),
      quoted: async (_quotes, _question, option) =>
        reply(right.has(option) ? "supports" : "contradicts", ["supports", "contradicts", "says_nothing"]),
      about: async () =>
        reply("behaviour", ["bring", "arrange", "let_in", "arrival_facts", "behaviour", "leaving", "charges"]),
    };
    const engine = new Engine(x.jobs, x.source, clients, x.store.now),
      result = await engine.make(x.current.buildingId);
    assert(
      ["active", "pending"].includes(result.status),
      JSON.stringify({
        error: result.report.error,
        rejected: result.report.rejections.map((r) => [r.rule, r.code, r.reasons]),
      }),
    );
    assert(result.report.accepted >= 5);
    assert.equal(result.report.selected, 8);
    assert(result.report.steps.some((s) => s.step === "write" && s.ok));
    assert(result.report.steps.some((s) => s.step === "check" && s.ok));
    assert(
      result.report.checked!.every(
        (c) => c.wordingVerdicts?.length === 2 && c.quoteVerdicts?.length === 4 && c.verdicts.length === 4,
      ),
    );
    assert.equal((await x.jobs.get(result.id))!.status, result.status);
  } finally {
    quiet();
    await x.store.close();
  }
});

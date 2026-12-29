import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { AppError, config } from "../src/config.ts";
import { bounded, timeLeft } from "../src/deadline.ts";
import { canPass, pauseBefore, providerCall } from "../src/provider-call.ts";
import type { CallRecord } from "../src/provider-call.ts";
import { failure, logged, logTo } from "../src/run-log.ts";
import type { StepRecord } from "../src/run-log.ts";

const usage = { inputTokens: 1, outputTokens: 1, costUsd: 0, costKind: "reported" as const },
  good = { model: "stub", usage };
const http = (status: number, headers: Record<string, string> = {}) =>
  Anthropic.APIError.generate(
    status,
    { error: { type: "x", message: "secret page text" } },
    "secret page text",
    new Headers(headers),
  );

test("only causes that can pass on their own are worth a second call", () => {
  for (const status of [408, 429, 500, 503, 529]) assert.equal(canPass(http(status)), true, String(status));
  for (const status of [400, 401, 403, 404, 413, 422]) assert.equal(canPass(http(status)), false, String(status));
  assert.equal(canPass(new Anthropic.APIConnectionError({ message: "x" })), true);
  assert.equal(canPass(Object.assign(new Error("x"), { cause: { code: "ECONNRESET" } })), true);
  assert.equal(canPass({ error: { error: { type: "overloaded_error" } } }), true);
  assert.equal(canPass(new AppError(504, "generation_timeout", "x")), true);
  assert.equal(canPass(new AppError(502, "writer_form", "x")), false);
  assert.equal(canPass(new TypeError("a mistake of ours")), false);
});

test("the pause doubles up to a limit, and the wish of the provider wins", () => {
  const { retryBaseMs: base, retryMaxMs: max } = config.generation,
    plain = new Error("x");
  assert.equal(pauseBefore(2, plain, 0, 1), base);
  assert.equal(pauseBefore(3, plain, 0, 1), base * 2);
  assert.equal(pauseBefore(2, plain, 0, 0), base / 2);
  assert.equal(pauseBefore(20, plain, 0, 1), max);
  assert.equal(pauseBefore(2, http(429, { "retry-after": "7" })), 7000);
  assert.equal(
    pauseBefore(2, http(503, { "retry-after": "Tue, 29 Dec 2026 12:00:09 GMT" }), Date.parse("2026-12-29T12:00:00Z")),
    9000,
  );
  assert.equal(pauseBefore(2, http(429, { "retry-after": "soon" }), 0, 1), base);
});

test("a second call only starts if it fits into the time that is left", async () => {
  const run = (ms: number, error: unknown) => {
    const calls: CallRecord[] = [];
    let tries = 0;
    return bounded(
      (signal) =>
        providerCall("judge", calls, signal, async () => {
          if (++tries === 1) throw error;
          return good;
        }),
      ms,
    )
      .then(
        () => "ok",
        (e) => e,
      )
      .then((end) => ({ end, tries, calls }));
  };
  const quick = await run(5000, http(503));
  assert.equal(quick.end, "ok");
  assert.equal(quick.tries, 2);
  assert(quick.calls[1].waitedMs! > 0);
  assert.equal(quick.calls[0].error!.status, 503);
  const wait = await run(5000, http(429, { "retry-after": "60" }));
  assert.equal(wait.end.status, 429);
  assert.equal(wait.tries, 1);
  const refused = await run(5000, http(401));
  assert.equal(refused.end.status, 401);
  assert.equal(refused.tries, 1);
});

test("a step inside another one shares its time budget", async () => {
  await bounded(async (outer) => {
    assert(timeLeft(outer) <= 1000);
    await bounded(
      async (inner) => {
        assert(timeLeft(inner) <= 1000);
      },
      60_000,
      outer,
    );
  }, 1000);
  assert.equal(timeLeft(new AbortController().signal), Infinity);
});

test("the log has one line per step and never what a guest, a key or a page says", async () => {
  const lines: string[] = [],
    back = logTo((line) => lines.push(line)),
    kept: StepRecord[] = [];
  try {
    assert.equal(await logged("run-1", "rules", kept, async () => 5), 5);
    await assert.rejects(
      logged("run-1", "write", kept, async () => {
        throw http(529);
      }),
    );
    await assert.rejects(
      logged("run-1", "judge", kept, async () => {
        throw new Error("Zebulon, secret page text, sk-key");
      }),
    );
  } finally {
    back();
  }
  assert.equal(lines.length, 3);
  const [ok, busy, odd] = lines.map((l) => JSON.parse(l));
  assert.deepEqual([ok.run, ok.step, ok.ok], ["run-1", "rules", true]);
  assert.equal(busy.status, 529);
  assert.deepEqual([odd.code, odd.cause], ["unexpected", "Error"]);
  assert(!/secret|Zebulon|sk-/.test(lines.join("")));
  assert.deepEqual(
    kept.map((k) => k.step),
    ["rules", "write", "judge"],
  );
  assert.deepEqual(failure(new AppError(409, "rules_changed_during_generation", "x")), {
    code: "rules_changed_during_generation",
  });
});

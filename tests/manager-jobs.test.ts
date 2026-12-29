import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";
import { requestId, type RequestIdentity } from "../src/idempotency.ts";
import { AppError } from "../src/config.ts";

test("manager starts a job, leaves, returns and chooses the held draft by run id", async () => {
  const store = new Store("memory://");
  await store.init();
  const buildingId = "harbor-lofts",
    runId = requestId(),
    quiz = await store.currentQuiz(buildingId);
  const startedAt = store.now().toISOString(),
    calls: RequestIdentity[] = [];
  let status = "running";
  Object.assign(store, {
    generation: {
      ready: () => true,
      jobs: {
        latest: async () => ({
          id: runId,
          startedAt,
          status,
          quizId: status === "active" ? quiz.id : null,
          report: { missingTopics: ["parking"], steps: [{ step: "check", ok: true }] },
        }),
      },
      start: async (id: string, identity: RequestIdentity) => {
        assert.equal(id, buildingId);
        calls.push(identity);
        if (status === "failed") throw new AppError(429, "generation_limit", "internal only");
        return { id: runId, status };
      },
      promote: async (id: string, run: string, identity: RequestIdentity) => {
        assert.equal(id, buildingId);
        assert.equal(run, runId);
        calls.push(identity);
        status = "active";
      },
    },
  });
  const server = createServer(handler(store, "http://127.0.0.1:0"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert(addr && typeof addr !== "string");
    const base = "http://127.0.0.1:" + addr.port;
    const post = (path: string, key: string) =>
      fetch(base + path, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ buildingId, runId, requestId: key }),
      });
    const start = "/manager/quizzes",
      use = "/manager/use",
      a = requestId(),
      b = requestId();
    const response = await post(start, a);
    assert.equal(response.status, 303);
    const read = async () => await (await fetch(base + response.headers.get("location"))).text();
    const running = await read();
    assert.match(
      running,
      /<li class="past">Writing the questions<\/li><li aria-current="step">Checking the questions<\/li>/,
    );
    assert(!running.includes("Write new questions"));
    status = "pending";
    assert.match(await read(), /Use them anyway/);
    assert.equal((await post(use, b)).status, 303);
    assert.match(await read(), /The new questions are ready/);
    assert.deepEqual(calls, [
      { key: a, path: start, role: "manager" },
      { key: b, path: use, role: "manager" },
    ]);
    status = "failed";
    const limit = await post(start, requestId());
    assert.equal(limit.status, 429);
    const page = await limit.text();
    assert.match(page, /tries for today/);
    assert(!page.includes("internal only"));
    assert.equal((await post(start, "")).status, 400);
  } finally {
    server.closeAllConnections();
    server.close();
    await store.close();
  }
});

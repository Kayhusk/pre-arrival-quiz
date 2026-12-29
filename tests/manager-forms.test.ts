import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";
import { requestId } from "../src/idempotency.ts";
import { config } from "../src/config.ts";

test("the manager removes one question once, while the trial ignores guest fields", async () => {
  const store = new Store("memory://", undefined, () => new Date("2026-12-31T16:00:00Z"));
  await store.init();
  const app = createServer(handler(store, "http://127.0.0.1:0"));
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  try {
    const addr = app.address();
    assert(addr && typeof addr !== "string");
    const base = "http://127.0.0.1:" + addr.port;
    const post = (path: string, data: Record<string, string>) =>
      fetch(base + path, { method: "POST", redirect: "manual", body: new URLSearchParams(data) });
    const buildingId = "harbor-lofts",
      quiz = await store.currentQuiz(buildingId);
    const page = await (await fetch(base + "/manager/quizzes?building=" + buildingId)).text();
    assert.match(page, /name="acknowledge" value="1"/);
    assert.match(page, /action="\/manager\/remove"/);
    assert(!page.includes('href="/desk'));
    const form = {
      buildingId,
      requestId: requestId(),
      quizId: quiz.id,
      questionId: quiz.questions[0].id,
      reason: "Two answers sound alike",
      acknowledge: "1",
    };
    const remove = "/manager/remove";
    for (const response of await Promise.all([post(remove, form), post(remove, form)]))
      assert.equal(response.status, 303);
    assert.equal((await store.currentQuiz(buildingId)).questions.length, quiz.questions.length - 1);
    const stale = await post(remove, { ...form, requestId: requestId(), questionId: quiz.questions[1].id });
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /nothing was taken out/);
    const sample = await post("/try", {
      buildingId,
      requestId: requestId(),
      guestName: "Fake",
      arrivalDate: "1970-01-01",
    });
    const row = await store.arrival(sample.headers.get("location")!.split("/").at(-1)!);
    assert.equal(row.guestName, config.demoGuestNames[0]);
    const second = await post("/try", { buildingId, requestId: requestId() });
    const other = await store.arrival(second.headers.get("location")!.split("/").at(-1)!);
    assert.notEqual(other.guestName, row.guestName);
    for (const [query, back] of [
      ["", "/"],
      ["?from=desk", "/desk?building=" + buildingId],
      ["?from=questions", "/manager/quizzes?building=" + buildingId],
      ["?from=https://other.example", "/"],
    ]) {
      const rules = await (await fetch(base + "/rules/" + buildingId + query)).text();
      assert(rules.includes('href="' + back + '"'));
    }
    assert.equal(row.arrivalDate, "2027-01-01");
    assert(row.isDemo);
    const link = { buildingId, requestId: requestId(), guestName: "Example", arrivalDate: "2027-01-01" };
    const [a, b] = await Promise.all([post("/arrivals", link), post("/arrivals", link)]);
    assert.equal(a.status, 303);
    assert.equal(a.headers.get("location"), b.headers.get("location"));
    assert.match(await (await fetch(base + a.headers.get("location"))).text(), /id="guest-link"/);
    const report = await store.manager(buildingId, { includeDemo: false });
    assert.equal(report.totalArrivals, 1);
  } finally {
    app.closeAllConnections();
    app.close();
    await store.close();
  }
});

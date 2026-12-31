import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";
import { config } from "../src/config.ts";
import { dayInZone } from "../src/dates.ts";

test("API errors name their inputs, and guest questions say whether one or several picks are accepted", async () => {
  const store = new Store();
  await store.init();
  const server = createServer(handler(store, "http://127.0.0.1:0"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const at = server.address();
  assert(at && typeof at !== "string");
  const base = "http://127.0.0.1:" + at.port,
    today = dayInZone(config.buildings[0].timeZone, new Date());
  try {
    for (const path of ["/api/desk", "/api/manager"]) {
      const missing = await fetch(base + path);
      assert.equal(missing.status, 400);
      assert.match((await missing.json()).message, /buildingId/);
      assert.equal((await fetch(base + path + "?buildingId=does-not-exist")).status, 404);
    }
    const refused = await fetch(base + "/api/arrivals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ buildingId: "harbor-lofts", guestName: "API example", arrivalDate: today }),
    });
    assert.equal(refused.status, 400);
    const problem = await refused.json();
    assert.match(problem.message, /Idempotency-Key/);
    assert.match(problem.message, /POST \/api\/arrivals/);
    const quiz = await store.currentQuiz("harbor-lofts"),
      one = quiz.questions.find((q) => q.correctOptionIds.length === 1)!;
    one.pick = "one";
    await store.db.query("UPDATE quiz_versions SET definition=$2 WHERE id=$1", [quiz.id, JSON.stringify(quiz)]);
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "API guest",
      arrivalDate: today,
    });
    const row = (await (await fetch(base + "/api/desk?buildingId=harbor-lofts")).json()).arrivals[0];
    assert(row.updates.copy.draftId);
    assert.deepEqual(Object.keys(row.updates.copy).sort(), ["draftId", "kind", "pageHash"]);
    assert(!Object.hasOwn(row.updates.copy, "leftOut"));
    assert.deepEqual(
      Object.keys(row.updates).sort(),
      [
        "arrangementNeedsCheck",
        "baselineHash",
        "changes",
        "copy",
        "history",
        "observed",
        "pageChecks",
        "pageHash",
      ].sort(),
    );
    const reply = await (await fetch(base + "/api/guest/" + arrival.token)).json();
    const shown = reply.quiz.questions.find((q: { id: string }) => q.id === one.id);
    assert.equal(shown.pick, "one");
    assert.equal(shown.instruction, "Pick one.");
    for (const q of reply.quiz.questions) {
      assert.equal(q.instruction, q.pick === "one" ? "Pick one." : "Choose all that apply.");
      assert(!Object.hasOwn(q, "correctOptionIds"));
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

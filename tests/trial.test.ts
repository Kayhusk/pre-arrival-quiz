import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "./store-fixture.ts";
import { createTrial } from "../src/trial.ts";
test("sample bookings have a shared daily limit and one result per submitted form", async () => {
  let now = new Date("2026-12-31T16:00:00Z");
  const store = new Store("memory://", undefined, () => now);
  await store.init();
  try {
    const submit = (id: string, house = "harbor-lofts") => createTrial(store, house, id, 1, ["Example"]);
    const id = randomUUID(),
      [first, second] = await Promise.all([submit(id), submit(id)]);
    assert.equal(first, second);
    assert.equal((await store.arrival(first)).arrivalDate, "2027-01-01");
    await assert.rejects(submit(id, "pine-court"), /already used/);
    await assert.rejects(submit(randomUUID(), "pine-court"), /full/);
    assert.equal((await store.manager("harbor-lofts")).totalArrivals, 1);
    assert.equal((await store.manager("harbor-lofts")).demoCount, 1);
    assert.equal((await store.manager("harbor-lofts", { includeDemo: false })).totalArrivals, 0);
    now = new Date("2027-01-01T16:00:00Z");
    assert.equal(await submit(id), first);
    const outcomes = await Promise.allSettled([submit(randomUUID()), submit(randomUUID())]);
    assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
    assert.equal((await store.arrival(first)).arrivalDate, "2027-01-01");
  } finally {
    await store.close();
  }
});

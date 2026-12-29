import { test } from "node:test";
import assert from "node:assert/strict";
import { LiveStore as Store } from "./store-fixture.ts";
import { idempotent, requestId } from "../src/idempotency.ts";

test("a concurrent repeated write returns the first result, bound to role, address and body", async () => {
  const store = new Store();
  await store.init();
  try {
    const identity = { key: requestId(), role: "desk", path: "/api/arrivals" };
    let calls = 0;
    const work = async () => ({ guestUrl: "/guest/only-this-result", calls: ++calls });
    const [a, b] = await Promise.all([
      idempotent(store.db, identity, { name: "Example", day: "tomorrow" }, work),
      idempotent(store.db, identity, { day: "tomorrow", name: "Example" }, work),
    ]);
    assert.deepEqual(a, b);
    assert.equal(calls, 1);
    for (const [who, body] of [
      [
        { ...identity, role: "manager" },
        { name: "Example", day: "tomorrow" },
      ],
      [
        { ...identity, path: "/arrivals" },
        { name: "Example", day: "tomorrow" },
      ],
      [identity, { name: "Another", day: "tomorrow" }],
    ] as const)
      await assert.rejects(idempotent(store.db, who, body, work), /already used/);
    assert.equal(calls, 1);
    await assert.rejects(idempotent(store.db, { ...identity, key: "" }, {}, work), /fresh form/);
  } finally {
    await store.close();
  }
});

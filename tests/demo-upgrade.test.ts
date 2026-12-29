import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "./store-fixture.ts";
import { installSamples } from "../src/demo.ts";
import { addDays } from "../src/dates.ts";

// The two houses and names as shipped in 0.2.0, independent of today's fixture.
const legacy = {
  "harbor-lofts": [
    ["Iris Cole", 0],
    ["Tom Baker", 1],
    ["Mia Grant", 2],
    ["Paul Shaw", 2],
  ],
  "pine-court": [
    ["Nora Field", 0],
    ["Ben Ortiz", 1],
    ["Lena Moss", 1],
    ["Omar Reed", 1],
    ["Grace Lin", 2],
  ],
} as const;

test("upgrade keeps two old sample sets out of learning and rolls only the latest set forward", async () => {
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T16:00:00Z"));
  await store.init();
  try {
    for (const start of ["2026-12-29", "2026-12-30"]) {
      for (const [buildingId, guests] of Object.entries(legacy)) {
        for (const [name, days] of guests) {
          await store.createArrival({ buildingId, guestName: "Demo " + name, arrivalDate: addDays(start, days) });
        }
      }
    }
    const separate = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Demo Tom Baker",
      arrivalDate: "2027-01-04",
    });
    await store.init();
    assert.equal((await store.manager("harbor-lofts", { includeDemo: false })).totalArrivals, 1);
    assert.equal((await store.manager("pine-court", { includeDemo: false })).totalArrivals, 0);
    assert.deepEqual(await installSamples(store), { created: 0, skipped: 9 });
    assert.deepEqual(await installSamples(store), { created: 0, skipped: 9 });
    assert.equal((await store.arrival(separate.token)).isDemo, false);
    const samples = (
      await store.db.query<{ name: string; day: string; moving: number | null }>(
        "SELECT guest_name AS name, arrival_date AS day, demo_days AS moving FROM arrivals WHERE is_demo ORDER BY arrival_date",
      )
    ).rows;
    assert.equal(samples.length, 18);
    assert.equal(samples.filter((r) => r.moving != null).length, 9);
    assert.deepEqual(
      samples.filter((r) => r.name === "Sam Rivera").map((r) => [r.day, r.moving]),
      [
        ["2026-12-30", null],
        ["2026-12-31", 1],
      ],
    );
  } finally {
    await store.close();
  }
});

test("sample desk actions follow the same clock as the stay and expire the next day", async () => {
  let now = new Date("2031-12-31T17:00:00Z");
  const store = new Store("memory://", undefined, () => now);
  await store.init();
  try {
    await installSamples(store);
    const marked = async () => [
      (await store.desk("harbor-lofts")).some((r) => r.actions.messageSentAt),
      (await store.desk("pine-court")).some((r) => r.actions.settledAt),
    ];
    assert.deepEqual(await marked(), [true, true]);
    now = new Date("2032-01-01T17:00:00Z");
    assert.deepEqual(await marked(), [false, false]);
  } finally {
    await store.close();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "./store-fixture.ts";
import { RuleSource } from "../src/rule-source.ts";
import { config } from "../src/config.ts";

test("a bundled file is read on the next view while an internet address keeps its outage cache", async () => {
  const store = new Store("memory://");
  await store.init();
  const building = config.buildings[0],
    original = building.rulesUrl;
  const now = () => new Date("2026-12-30T20:00:00Z");
  try {
    assert(original.startsWith("/"));
    let page = "Parking costs $18 per night.",
      reads = 0;
    const local = new RuleSource(store.db, "http://127.0.0.1:8811", { now });
    local.readLocal = () => {
      reads++;
      return page;
    };
    assert.equal((await local.recent(building.id)).text, page);
    page = "Parking costs $25 per night.";
    assert.equal((await local.recent(building.id)).text, page, "the same clock tick reads the saved file");
    assert.equal(reads, 2);
    building.rulesUrl = "https://rules.example/house.md";
    let requests = 0;
    const remote = new RuleSource(store.db, "http://127.0.0.1:8811", {
      now,
      fetcher: async () => {
        requests++;
        throw new Error("offline");
      },
    });
    const first = await remote.recent(building.id);
    assert(first.cached);
    assert((await remote.recent(building.id)).cached);
    assert.equal(requests, 1, "an outage is still cached for the configured interval");
  } finally {
    building.rulesUrl = original;
    await store.close();
  }
});

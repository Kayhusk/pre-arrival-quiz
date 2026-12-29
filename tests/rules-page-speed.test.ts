import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { rulesAbout } from "../src/rules-page.ts";
import { config } from "../src/config.ts";

test("twenty guests can read one long paragraph without expanding unrelated sentences", () => {
  const page = "# House rules\n\n" + "Keep the shared lobby clear. ".repeat(4450) + "Parking costs $18 per night.";
  assert(Buffer.byteLength(page) > 120_000 && Buffer.byteLength(page) < 128 * 1024);
  const words = config.topics.find((t) => t.id === "parking")!.words,
    start = performance.now();
  for (let guest = 0; guest < 20; guest++) {
    assert.deepEqual(rulesAbout(page, words), ["Parking costs $18 per night."]);
    assert(performance.now() - start < 2000, `Guest ${guest + 1}, elapsed ${Math.round(performance.now() - start)} ms`);
  }
  const changed = page.replace("$18", "$19");
  assert.deepEqual(rulesAbout(changed, words), ["Parking costs $19 per night."]);
  const result = rulesAbout(page, words);
  result.pop();
  assert.deepEqual(rulesAbout(page, words), ["Parking costs $18 per night."]);
});

import { reviewedChanges } from "./comparison-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleChanges } from "../src/rule-changes.ts";
import { changeParagraphs } from "../src/store-updates.ts";

const noCar = {
  parking: { answer: "no" as const, ask: "Car?", says: "No car" },
  pets: { answer: "no" as const, ask: "Animal?", says: "No animal" },
};
for (const wording of [
  "everyone enters through the garage ramp",
  "EVERYBODY enters through the garage ramp",
  "all guests enter through the garage ramp",
])
  test(`a clerk includes pedestrians under Parking: ${wording}`, () => {
    const before = "## Parking\n",
      after = `${before}From January 2 to 8 the River Street front door is closed for repairs; ${wording}.\n`;
    for (const stay of [noCar, null]) {
      const pending = ruleChanges(before, after, stay);
      assert(pending[0].pending);
      assert.deepEqual(changeParagraphs(pending), []);
      const changes = reviewedChanges(before, after, stay);
      assert(changeParagraphs(changes).join("\n").includes(wording));
      assert.equal(changes.length, 1);
      assert.deepEqual(changes[0].conditional, []);
      assert(!changeParagraphs(changes).join("\n").includes("If you come by car"));
    }
    assert.equal(reviewedChanges(after, before, noCar).length, 1, "the same inclusive readers hear of its removal");
  });

test("a clerk can include everyone under Pets or limit a garage notice to drivers", () => {
  assert.equal(
    reviewedChanges("## Pets\n", "## Pets\nEverybody must keep the courtyard gate closed.\n", noCar).length,
    1,
  );
  for (const sentence of [
    "Every guest pays $5 for the garage lift.",
    "During a fire drill, meet in the parking lot.",
    "A spot costs $25 per night.",
  ]) {
    const page = `## Parking\n${sentence}\n`;
    assert(ruleChanges("## Parking\n", page, noCar)[0].pending, sentence);
    assert.equal(reviewedChanges("## Parking\n", page, noCar, "parking").length, 0, sentence);
    assert(
      changeParagraphs(reviewedChanges("## Parking\n", page, noCar))
        .join("\n")
        .includes(sentence),
    );
  }
});

test("a replacement under one heading ends on today's wording after the removed line", () => {
  const before = "## Entrance\nUse the River Street door for arrivals.\n",
    after = "## Entrance\nThe east gate is closed until Friday.\n";
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 2);
  for (const linkOnly of [false, true]) {
    const text = changeParagraphs(changes, linkOnly).join("\n");
    assert(text.includes("Now:\nThe east gate is closed until Friday."), text);
    assert(text.indexOf("The east gate") > text.indexOf("Use the River Street door"), text);
    assert(text.indexOf("One line no longer applies.") < text.indexOf("Use the River Street door"), text);
  }
});

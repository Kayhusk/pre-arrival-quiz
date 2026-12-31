import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.ts";
import { ruleChanges } from "../src/rule-changes.ts";
import { changesPanel } from "../src/updates-view.ts";

function comparisonPanel(before: string, after: string, saved = false) {
  const reviews = ruleChanges(before, after, null).map((change) => ({
    ...change,
    pending: !saved && change.pending,
    pageHash: "current",
    arrivals: { everybody: [], parking: [], "second-car": [], pets: [], visitors: [] },
    addedInSameSave: [],
    excludedFor: {},
  }));
  return changesPanel("harbor-lofts", [], new Date(), { guest: "", did: "", review: true }, reviews);
}

function questions(before: string, after: string) {
  return comparisonPanel(before, after).notice;
}

test("a renamed section asks about meaning, with unchanged lines once and no answer picked", () => {
  const before = "## Allowed on the roof\n- Charcoal grills\n- Plants\n";
  const html = questions(before, before.replace("Allowed", "Banned"));
  assert.match(html, /The heading changed. Do the lines below still mean the same\?/);
  assert.match(html, /<mark class="word-change">Allowed<\/mark> on the roof/);
  assert.match(html, /<mark class="word-change">Banned<\/mark> on the roof/);
  assert.equal(html.split("Charcoal grills").length, 2);
  assert(html.indexOf("Charcoal grills") > html.indexOf("Banned"));
  assert(html.indexOf("Plants") < html.indexOf("Who needs to know?"));
  assert.match(html, /Everybody[^]*Nobody. It still means the same/);
  assert.match(html, /value="unchanged"/);
  assert.doesNotMatch(html, /value="metadata"| checked|<summary>/);
});

test("a long section folds only the remaining lines, keeping each bullet together", () => {
  const lines = Array.from({ length: config.reviewLinesShown + 1 }, (_, i) => "- Item " + i + ". Read this first.");
  const old = "## Parking\n" + lines.join("\n");
  const html = questions(old, old.replace("Parking", "Cars and parking"));
  assert.match(html, /<summary>1 more line<\/summary>/);
  assert.equal(html.split("<summary>")[0].split("Read this first.").length - 1, config.reviewLinesShown);
  assert.equal(html.split("Read this first.").length - 1, lines.length);
});

for (const [kind, body] of [
  ["list", "- Candles\n- Grills"],
  ["table", "| Item | Where |\n| --- | --- |\n| Candles | Roof |"],
])
  test("a changed introduction keeps the " + kind + " in view", () => {
    const old = "## Extras\nAllowed here:\n\n" + body;
    const html = questions(old, old.replace("Allowed", "Banned"));
    assert(html.includes("The line above this " + kind + " changed."));
    assert.doesNotMatch(html, /still mean the same|It still means the same/);
    assert.match(html, /Nobody\. Only the wording changed/);
    assert.equal(html.split("Candles").length, 2);
    assert.doesNotMatch(html, /value="metadata"/);
  });

test("a price or a ban above unchanged items is a rule in its own right", () => {
  for (const [intro, next] of [
    ["A storage box costs $18 per night:", "A storage box costs $25 per night:"],
    ["Pets are not allowed. Bring these:", "Pets are allowed. Bring these:"],
  ]) {
    const before = "## Storage\n" + intro + "\n- A permit\n- A tag\n";
    const html = questions(before, before.replace(intro, next));
    assert.doesNotMatch(html, /still mean the same|It still means the same/);
    assert.match(html, /Nobody\. Only the wording changed/);
    assert.match(html.replace(/<[^>]*>/g, ""), /A permit.*A tag/);
    assert(html.replace(/<[^>]*>/g, "").includes(next));
  }
});

test("a number changing in a heading gets the ordinary rule card", () => {
  const old = "## Extras for $18\n- Helmets\n- Boots\n";
  const html = questions(old, old.replace("$18", "$25"));
  assert.doesNotMatch(html, /The heading changed|It still means the same/);
  assert.match(html, /Nobody\. Only the wording changed/);
  assert.match(html, /\$25/);
  assert.match(questions(old, old.replace("Extras", "Equipment")), /The heading changed/);
});

test("a moved item shows its old introduction alone under Before", () => {
  const old = "## Patio\nAllowed outside:\n- Charcoal grills\n- Plants\n\nNot allowed outside:\n- Wet towels\n";
  const next = old.replace("- Charcoal grills\n", "") + "- Charcoal grills\n";
  const [moved] = ruleChanges(old, next, null);
  assert.equal(moved.cardBefore, "Allowed outside:\n- Charcoal grills");
  assert.equal(moved.cardAfter, "Not allowed outside:\n- Charcoal grills");
});

test("a simultaneous change to a rule never claims only its heading changed", () => {
  const old = "## Extras\n- Helmets cost $5.\n- Boots available upstairs.\n";
  const html = questions(old, old.replace("Extras", "Equipment").replace("$5", "$8"));
  assert.doesNotMatch(html, /The heading changed/);
  assert.match(html, /value="metadata"/);
  assert.match(html, /\$8/);
});

test("an introduction keeps its location and the sentence that gives the list its meaning", () => {
  const before = "## Roof terrace\nPets are not allowed. Bring these:\n- A permit\n- A tag\n";
  const html = questions(before, before.replace("Bring these:", "Service dogs need these:"));
  assert.match(html, /The line above this list changed/);
  assert.match(html, /Roof terrace/);
  assert.match(html, /Pets are not allowed\. <mark class="word-change">Service/);
  assert.equal(html.split("A permit").length, 2);
});

test("saved heading and list changes show the section once without asking again", () => {
  const before = "## Allowed on the roof\n- Charcoal grills\n- Plants\n\n## Patio\nAllowed here:\n- Candles\n";
  const { html } = comparisonPanel(before, before.replaceAll("Allowed", "Banned"), true);
  assert.match(html, /<h3>Banned on the roof<\/h3>/);
  assert.match(html, /<h3>Patio<\/h3>/);
  assert.equal(html.split("Patio").length, 2);
  assert.doesNotMatch(html, /still mean the same\?/);
  assert.match(html, /Charcoal grills/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { isDue, ruleChanges, type RuleDecision } from "../src/rule-changes.ts";
import { changeParagraphs } from "../src/store-updates.ts";

const cases = [
  {
    name: "a new towel keeps the whole introduction",
    before: "Never leave these outside. The fire code requires it. This covers:\n- Candles\n",
    after: "Never leave these outside. The fire code requires it. This covers:\n- Candles\n- Wet towels\n",
    piece: 'New under "Never leave these outside. The fire code requires it. This covers:"\n- Wet towels',
  },
  {
    name: "a reworded introduction keeps its ban ahead of its items",
    before: "Pets are not allowed. Bring these:\n- A permit\n- A tag\n",
    after: "Pets are not allowed. Service dogs need these:\n- A permit\n- A tag\n",
    piece: "Pets are not allowed. Service dogs need these:\n- A permit\n- A tag",
    prior: "Bring these:",
  },
  {
    name: "a removed closure is named even for a guest with only a link",
    before: "The dog run is closed this week. Bring these:\n- A leash\n",
    after: "Bring these:\n- A leash\n",
    piece: "Bring these:\n- A leash",
    gone: "The dog run is closed this week.",
  },
  {
    name: "fees replacing a sentence keep nearby rules current",
    before:
      "Check-out is at 10:00 AM. A missing key costs $60 and forces a lock change. Leave both keys on the counter.\n",
    after:
      "Check-out is at 10:00 AM. Leave both keys on the counter. Fees at check-out:\n- Missing key: $90\n- Lock change: $40\n",
    piece:
      "Check-out is at 10:00 AM. Leave both keys on the counter. Fees at check-out:\n- Missing key: $90\n- Lock change: $40",
    prior: "A missing key costs $60 and forces a lock change.",
    linkReplacement: true,
  },
  {
    name: "a changed price introduction carries its items once",
    before: "A storage box costs $18 per night:\n- Pick it up at the desk.\n- Bring it back clean.\n",
    after: "A storage box costs $25 per night:\n- Pick it up at the desk.\n- Bring it back clean.\n",
    piece: "A storage box costs $25 per night:\n- Pick it up at the desk.\n- Bring it back clean.",
    prior: "A storage box costs $18 per night:",
  },
  {
    name: "a deleted permission ends on the restriction now above its items",
    before: "Not allowed outside:\n- Wet towels\n\nAllowed outside:\n- Charcoal grills\n",
    after: "Not allowed outside:\n- Wet towels\n\n- Charcoal grills\n",
    piece: "Not allowed outside:\n- Charcoal grills",
    gone: "Allowed outside:",
  },
];

const decidedChanges = (before: string, after: string) => {
  const decisions: RuleDecision[] = ruleChanges(before, after, null).map((change) => ({
    ...change.unit,
    id: change.id,
    edit: change.id,
    audience: "everybody",
    readers: "everybody",
  }));
  return ruleChanges(before, after, null, decisions);
};

test("new items under separate introductions each have their own label and remainder note", () => {
  const before = "## House\nPets are not allowed.\n- Cats\n\nFees at check-out:\n- Missing key: $60\n";
  const after = before
    .replace("- Cats", "- Cats\n- Dogs")
    .replace("- Missing key: $60", "- Missing key: $60\n- Glass: $15");
  for (const link of [false, true]) {
    const text = changeParagraphs(decidedChanges(before, after), link).join("\n");
    assert.match(text, /New under "Pets are not allowed\."\n- Dogs\nThe rest of the list is in the house rules\./);
    assert.match(text, /New under "Fees at check-out:"\n- Glass: \$15\nThe rest of the list is in the house rules\./);
    assert.equal(text.match(/The rest of the list/g)?.length, 2);
  }
});

test("removing the only item and its subitem never ends on an empty current introduction", () => {
  const before = "## Outside\nNever leave these outside:\n- Wet towels\n  - Candles\n";
  const after = "## Outside\nNever leave these outside:\n";
  for (const link of [false, true]) {
    const text = changeParagraphs(decidedChanges(before, after), link).join("\n");
    assert.match(text, /It used to say: "Wet towels"/);
    assert.match(text, /It used to say: "Candles"/);
    assert.doesNotMatch(text, /Now:/);
  }
});

test("structured rule pieces separate earlier words from the current guest text", async () => {
  const { changePieces } = await import("../src/store-updates.ts");
  const before = "## House\nA spot costs $18.\n";
  const after = before.replace("$18", "$25");
  const changes = decidedChanges(before, after);
  const pieces = changePieces(changes);
  assert.equal(pieces.length, 1);
  assert.match(pieces[0].before, /\$18/);
  assert.match(pieces[0].text, /Now: A spot costs \$25\./);
  assert.doesNotMatch(pieces[0].text, /\$18|Before:/);
  assert.match(changeParagraphs(changes).join("\n"), /Before: A spot costs \$18\./);
});

for (const example of cases)
  for (const onlyLink of [false, true])
    test(`${example.name}: ${onlyLink ? "link" : "quiz"}`, () => {
      const before = "## House\n" + example.before;
      const after = "## House\n" + example.after;
      const choices: RuleDecision[] = ruleChanges(before, after, null).map((change) => ({
        ...change.unit,
        id: change.id,
        edit: change.id,
        audience: "everybody",
        readers: "everybody",
      }));
      const changes = ruleChanges(before, after, null, choices);
      const text = changeParagraphs(changes, onlyLink).join("\n\n");
      assert(text.includes(example.piece), text);
      assert.equal(text.split(example.piece).length - 1, 1, text);
      if (example.name.startsWith("a new towel")) {
        assert(text.includes(example.piece + "\nThe rest of the list is in the house rules."), text);
        assert.doesNotMatch(text, /still apply/);
      }
      if (example.gone) {
        assert(text.includes(`It used to say: "${example.gone}"`), text);
        assert(text.indexOf(example.gone) < text.indexOf("Now:"), text);
      }
      if (example.prior && !onlyLink) {
        assert(text.includes(`Before: ${example.prior}`) || text.includes(`It used to say: "${example.prior}"`), text);
      }
      if (onlyLink && example.prior) {
        if (example.linkReplacement) assert(text.includes(`It used to say: "${example.prior}"`), text);
        else assert(!text.includes(example.prior), text);
      }
    });

test("an introduction waits until the lines it introduces have an answer", () => {
  const before = "## Leaving\nLeave both keys on the counter. A missing key costs $60.\n";
  const after =
    "## Leaving\nLeave both keys on the counter. Fees at check-out:\n- Missing key: $90\n- Lock change: $40\n";
  const changes = ruleChanges(before, after, null);
  const intro = changes.find((change) => change.unit.after === "fees at check out")!;
  assert(intro);
  const chosen: RuleDecision = {
    ...intro.unit,
    id: intro.id,
    edit: intro.id,
    audience: "everybody",
    readers: "everybody",
  };
  const pending = ruleChanges(before, after, null, [chosen]);
  assert(pending.some((change) => change.pending));
  assert(!pending.some((change) => change.id === intro.id && isDue(change)));
});

test("a piece cannot carry a changed introduction before its other items are answered", () => {
  const before = "## Parking\nA spot costs $18 per night:\n- Level B1\n";
  const after = before.replace("$18", "$40") + "- Book ahead.\n- Ask for a key.\n";
  const decisions: RuleDecision[] = ruleChanges("", before, null).map((change) => ({
    ...change.unit,
    id: change.id,
    edit: change.id,
    readers: "parking",
    audience: "parking",
  }));
  const added = ruleChanges(before, after, null, decisions).find((change) => change.unit.after === "book ahead")!;
  decisions.push({ ...added.unit, id: added.id, edit: added.id, readers: "parking", audience: "parking" });
  const changes = ruleChanges(before, after, null, decisions);
  assert(changes.some((change) => change.pending));
  assert.equal(changeParagraphs(changes).join(""), "");
});

test("a removed duplicate names its standing introduction", () => {
  const before = "## House\nAllowed outside:\n- Candles\n\nNot allowed inside:\n- Candles\n";
  const after = before.replace("Not allowed inside:\n- Candles", "Not allowed inside:");
  const changes = ruleChanges(before, after, null).map((change) => ({ ...change, pending: false, suppressed: false }));
  assert.match(changeParagraphs(changes, true).join("\n"), /One line under "Not allowed inside:" no longer applies\./);
  for (const onlyLink of [false, true])
    assert.doesNotMatch(changeParagraphs(changes, onlyLink).join("\n"), /Now:|The rest of the list/);
});

for (const table of [false, true])
  test(`the list remainder note depends only on items left outside the message: ${table ? "table" : "bullets"}`, () => {
    const before =
      "## Leaving\nFees at check-out:\n" +
      (table
        ? "\n| Item | Fee |\n| --- | --- |\n| Missing key | $60 |\n| Broken glass | $15 |\n"
        : "- Missing key: $60\n- Broken glass: $15\n");
    const variants = [
      before.replace(table ? "| Broken glass | $15 |\n" : "- Broken glass: $15\n", ""),
      before + (table ? "| Long stays | No fees |\n" : "- No fees for stays of a month or more.\n"),
      before.replace("$15", "$20"),
    ];
    for (const after of variants) {
      const decisions = ruleChanges(before, after, null).map((change) => ({
        ...change.unit,
        id: change.id,
        edit: change.id,
        readers: "everybody" as const,
        audience: "everybody" as const,
      }));
      for (const onlyLink of [false, true]) {
        const text = changeParagraphs(ruleChanges(before, after, null, decisions), onlyLink).join("\n");
        assert(text.includes("The rest of the list is in the house rules."), text);
        assert.doesNotMatch(text, /still apply/);
        if (after.includes("No fees")) assert(text.includes('New under "Fees at check-out:"'), text);
      }
    }
    const decisions = ruleChanges("", before, null).map((change) => ({
      ...change.unit,
      id: change.id,
      edit: change.id,
      readers: "everybody" as const,
      audience: "everybody" as const,
    }));
    const complete = changeParagraphs(ruleChanges("", before, null, decisions)).join("\n");
    assert(complete.includes("There's a new rule.\n"), complete);
    assert.doesNotMatch(complete, /The rest of the list/);
  });

test("a different item in the same spot names the old item for link recipients", () => {
  const before = "## Balcony\nAllowed outside:\n- Candles\n";
  const after = before.replace("Candles", "Bikes");
  const choices = ruleChanges(before, after, null).map((change) => ({
    ...change.unit,
    id: change.id,
    edit: change.id,
    readers: "everybody" as const,
    audience: "everybody" as const,
  }));
  const text = changeParagraphs(ruleChanges(before, after, null, choices), true).join("\n");
  assert(text.includes('It used to say: "Candles"'), text);
  assert(text.includes("Now:\nAllowed outside:\n- Bikes"), text);
  assert(text.indexOf('It used to say: "Candles"') < text.indexOf("Now:"), text);
});

test("a price in a heading with mixed readers asks once and keeps that answer", () => {
  const page = (price: number) => `## Extras at $${price} per night\n- Drivers use B1.\n- Animals need a lead.\n`;
  const decisions: RuleDecision[] = ruleChanges("", page(18), null).map((change) => ({
    ...change.unit,
    id: change.id,
    edit: change.id,
    readers: change.after.includes("Drivers") ? "parking" : "pets",
    audience: change.after.includes("Drivers") ? "parking" : "pets",
  }));
  const first = ruleChanges(page(18), page(25), null, decisions);
  assert.equal(first.filter((change) => change.pending).length, 1);
  const chosen = first.find((change) => change.pending)!;
  decisions.push({
    ...chosen.unit,
    id: "heading-choice",
    edit: chosen.id,
    audience: "everybody",
    readers: "everybody",
  });
  for (const [before, after] of [
    [25, 18],
    [18, 30],
    [30, 25],
  ])
    assert(!ruleChanges(page(before), page(after), null, decisions).some((change) => change.pending));
});

test("a renamed heading is shown once and its earlier piece starts on a new row", () => {
  const before = "## Parking\n- Book ahead.\n- Use B1.\n";
  const after = before.replace("Parking", "Cars and parking");
  const decisions = ruleChanges(before, after, null).map((change) => ({
    ...change.unit,
    id: change.id,
    edit: change.id,
    audience: "everybody" as const,
    readers: "everybody" as const,
  }));
  for (const onlyLink of [false, true]) {
    const text = changeParagraphs(ruleChanges(before, after, null, decisions), onlyLink).join("\n");
    assert.equal(text.split("Cars and parking").length - 1, 1, text);
    if (!onlyLink) assert(text.includes("Before:\nParking:\n"), text);
  }
});

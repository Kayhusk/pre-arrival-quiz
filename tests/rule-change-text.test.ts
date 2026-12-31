import { reviewedChanges } from "./comparison-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDue, ruleChanges, ruleKey } from "../src/rule-changes.ts";
import { changeParagraphs } from "../src/store-updates.ts";
import type { Stay } from "../src/stay.ts";

const trip = (parking: "no" | "yes", pets: "no" | "yes" = "no"): Stay => ({
  parking: { answer: parking, ask: "Car?", says: "Car" },
  pets: { answer: pets, ask: "Animal?", says: "Animal" },
  visitors: { answer: "no", ask: "Visitors?", says: "Visitors" },
  "check-in": { answer: "no", ask: "Early?", says: "Early" },
});
const harbor = readFileSync("rules/house-rules-harbor-lofts.md", "utf8");
const pine = readFileSync("rules/house-rules-pine-court.md", "utf8");

test("clock spelling is quiet only with AM or PM, while quotes and real time changes stay intact", () => {
  for (const text of ["4 PM", "4:00 PM", "4 p.m.", "4pm"])
    assert.equal(
      ruleChanges("## Arrival\nCheck-in is at 4:00 PM.", `## Arrival\nCheck-in is at ${text}.`, null).length,
      0,
      text,
    );
  for (const text of ["4 AM", "4:30 PM", "5 PM", "4"])
    assert(
      ruleChanges("## Arrival\nCheck-in is at 4:00 PM.", `## Arrival\nCheck-in is at ${text}.`, null).length,
      text,
    );
  const changes = ruleChanges("## Arrival\nCheck-in is at 4 PM.", "## Arrival\nCheck-in is at 5:00 PM.", null);
  assert.equal(changes[0].before, "Check-in is at 4 PM.");
  assert.equal(changes[0].after, "Check-in is at 5:00 PM.");
});

test("a careful addition with old context never gives a guest a Before", () => {
  const before = "## Amenities\n- The gym is on the ground floor.\n- The roof is open all day. Closed on Mondays.\n",
    after = before.replace("The gym is on the ground floor.", "The gym is on the ground floor. Closed on Mondays.");
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 1);
  assert(changes[0].wordingOnly && !changes[0].unit.before && changes[0].before);
  const text = changeParagraphs(changes).join("\n");
  assert(!text.includes("Before:") && !text.includes("Now:"), text);
  assert(text.includes("The gym is on the ground floor. Closed on Mondays."), text);
});

test("car and animal conditions remain on their own headings when card order changes", () => {
  const before = "## Parking\n## Pets\n",
    after = "## Pets\nA pet fee is $40.\n## Parking\nA spot costs $25.\n";
  const changes = reviewedChanges(before, after, null, (card) => (card.after.includes("$40") ? "pets" : "parking"));
  const text = changeParagraphs(changes).join("\n");
  assert(text.includes("Pets - If you bring an animal\nA pet fee is $40."), text);
  assert(text.includes("Parking - If you come by car\nA spot costs $25."), text);
  assert.doesNotMatch(text, /[“”·]/);
});

for (const [heading, sentence] of [
  ["Amenities", "The water is off Tuesday while we fix the pipes above the garage."],
  ["Emergencies", "In an earthquake, wait in the parking lot."],
  ["Guests and visitors", "Everyone, guests and visitors alike, must show photo ID."],
  ["Guests and visitors", "The maximum occupancy is the legal maximum for the unit."],
]) {
  test(`a pedestrian receives the general instruction: ${sentence}`, () => {
    const before = `## ${heading}\n`,
      after = `${before}- ${sentence}\n`;
    const changes = reviewedChanges(before, after, trip("no"));
    assert.equal(changes.length, 1);
    assert.deepEqual(changes[0].conditional, []);
    assert(changeParagraphs(changes).join("\n").includes(sentence));
  });
}

test("a spot price waits for a choice even under Parking, then reaches drivers", () => {
  const before = "## Parking\n",
    after = `${before}- A spot costs $25 per night.\n`;
  assert(ruleChanges(before, after, trip("no"))[0].pending);
  assert.equal(reviewedChanges(before, after, trip("no"), "parking").length, 0);
  assert.equal(reviewedChanges(before, after, trip("yes"), "parking").length, 1);
  assert.deepEqual(reviewedChanges(before, after, null, "parking")[0].conditional, ["parking"]);
  assert.equal(
    reviewedChanges("## Amenities\n", "## Amenities\n- Electric cars must use the charging post.\n", trip("no")).length,
    1,
  );
});

test("a fire rule that gains a parking assembly point still reaches a pedestrian as a rule in force", () => {
  const changes = reviewedChanges(
    harbor,
    harbor.replace(
      "Do not use the elevator during a fire alarm.",
      "Do not use the elevator during a fire alarm. Meet in the parking lot across the street.",
    ),
    trip("no"),
  );
  const text = changeParagraphs(changes).join("\n");
  assert(text.includes("Meet in the parking lot across the street."), text);
  assert(!/This line was removed here|Removed from this section|Earlier wording/.test(text), text);
});

test("a terrace closing earlier is not removed for somebody without visitors", () => {
  const changes = reviewedChanges(
    harbor,
    harbor.replace(
      "The roof terrace closes at **10:00 PM** and has no lighting after that.",
      "The roof terrace closes at **8:00 PM** and has no lighting after that. Visitors must have left it by then.",
    ),
    trip("no"),
  );
  const text = changeParagraphs(changes).join("\n");
  assert(text.includes("8:00 PM") && text.includes("Visitors must have left"), text);
  assert(!/This line was removed here|Removed from this section|Earlier wording/.test(text), text);
});

test("adding a sentence inside a paragraph adds readers without taking its existing readers away", () => {
  const before = "## House\nKeep the door closed. Staff can help at the desk.\n";
  const after = before.trimEnd() + " Electric cars must use the marked space.\n";
  assert(reviewedChanges(before, after, trip("no")).some((change) => change.after.includes("Electric cars")));
  const parking = "## Parking\nCars need a permit.\n";
  const mixed = parking.trimEnd() + " Animals must stay on a lead.\n";
  assert(reviewedChanges(parking, mixed, trip("yes"), "pets", "parking").length);
  assert(reviewedChanges(parking, mixed, trip("no", "yes"), "pets", "parking").length);
});

test("an added dependent sentence shows unchanged context in Before as well as Now", () => {
  const before = "## Amenities\nLaundry closes at 10:00 PM.\n";
  const changes = ruleChanges(before, before.trimEnd() + " Visitors must have left by then.\n", null);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].before, "Laundry closes at 10:00 PM.");
  assert.equal(changes[0].after, "Laundry closes at 10:00 PM. Visitors must have left by then.");
});

test("an arrival instruction beside the pet rule reaches everybody when chosen", () => {
  const line = "Pets are not allowed, except registered service animals with documentation sent before arrival.";
  const after = harbor.replace(line, line + " Ask at the front desk first.");
  assert.equal(reviewedChanges(harbor, after, trip("no")).length, 1);
  assert.equal(reviewedChanges(harbor, after, trip("no", "yes")).length, 1);
});

test("the same permit under two headings keeps both audiences", () => {
  const page = (where: string) =>
    `## Pets\nYou need a permit from ${where}.\n\n## Parking\nYou need a permit from ${where}.\n`;
  for (const stay of [trip("yes"), trip("no", "yes")]) {
    const changes = reviewedChanges(page("the front desk"), page("the city, three days ahead"), stay, (card) =>
      card.heading === "Pets" ? "pets" : "parking",
    );
    assert.equal(changes.length, 1);
    assert(changes[0].after.includes("three days ahead"));
  }
});

test("sentence identities do not depend on another sentence edited beside them", () => {
  const first = "## Parking\nA second car costs $12 per night. The lot opens at 6 AM.\n";
  const sent = first.replace("$12", "$18");
  const today = sent.replace("6 AM", "7 AM");
  const older = ruleChanges(first, today, trip("yes")),
    newer = ruleChanges(sent, today, trip("yes"));
  assert.equal(older.length, 2);
  assert.equal(newer.length, 1);
  assert.equal(older.find((change) => change.after.includes("7 AM"))!.id, newer[0].id);
});

test("an added and removed copy names its place, and changed words can become an existing sentence", () => {
  const one = "## Roof terrace\nClosed on Mondays.\n\n## Gym\nOpen until 8 PM.\n";
  const two = one + "Closed on Mondays.\n";
  const added = reviewedChanges(one, two, null);
  assert.equal(added.length, 1);
  assert(changeParagraphs(added).join("\n").includes("Gym"));
  const removed = reviewedChanges(two, one, null);
  assert.equal(removed.length, 1);
  assert(changeParagraphs(removed).join("\n").includes("Gym"));
  const tuesday = one + "Closed on Tuesdays.\n";
  const changed = reviewedChanges(tuesday, two, null);
  assert.equal(changed.length, 1);
  assert(changed[0].before.includes("Tuesdays") && changed[0].after.includes("Mondays"));
  const gymFirst = "## Gym\nClosed on Mondays.\n\n## Roof terrace\nClosed on Mondays.\n";
  const left = reviewedChanges(gymFirst, gymFirst.replace("## Gym\nClosed on Mondays.", "## Gym"), null);
  assert.equal(left.length, 1);
  assert(changeParagraphs(left).join("\n").includes("Gym"));
});

test("equal sentences under one heading stay with their own bullet in both directions", () => {
  const page = "## Amenities\n- The gym opens at 6 AM.\n- The roof closes at 10 PM. Closed on Mondays.\n";
  const both = page.replace("6 AM.", "6 AM. Closed on Mondays.");
  for (const [before, after] of [
    [page, both],
    [both, page],
  ]) {
    const changes = reviewedChanges(before, after, null);
    assert.equal(changes.length, 1);
    const text = changeParagraphs(changes).join("\n");
    assert(text.includes("gym"), text);
    assert(!text.includes("roof"), text);
  }
});

test("a table's fee period belongs to its rows", () => {
  const table = (title: string) => `## Fees\n\n| Item | ${title} |\n|---|---|\n| Animal | $40 |\n`;
  const changes = ruleChanges(table("Fee per stay"), table("Fee per night"), null);
  assert.equal(changes.length, 1);
  assert(changes[0].before.includes("per stay") && changes[0].after.includes("per night"));
});

test("empty endpoints never broadcast every new rule or every removal", () => {
  const empty = "## Parking\n",
    page = empty + "- Cars need a permit.\n- Cars may not enter after 9 PM.\n";
  for (const [before, after] of [
    [empty, page],
    [page, empty],
  ]) {
    const all = ruleChanges(before, after, trip("yes"));
    assert.equal(all.length, 2);
    const one = all[0];
    const forced = ruleChanges(before, after, trip("no"), [
      {
        id: "press",
        edit: one.id,
        before: one.unit.before,
        after: one.unit.after,
        place: one.unit!.place,
        audience: "everybody",
      },
    ]);
    assert.equal(forced.length, 2);
    assert.deepEqual(
      forced.filter(isDue).map((c) => c.id),
      after === empty ? [] : [one.id],
    );
    assert(forced.find((c) => c.id !== one.id)?.pending);
  }
});

test("splitting a bullet or making a paragraph leaves unchanged sentences alone", () => {
  const split = harbor.replace("including balconies. The cleaning fee", "including balconies.\n- The cleaning fee");
  assert.deepEqual(ruleChanges(harbor, split, null), []);
  const joined = harbor.replace(/\n- Between quiet hours/, " Between quiet hours");
  assert.deepEqual(ruleChanges(harbor, joined, null), []);
});

test("a changed dependent sentence carries its antecedent and an abbreviated time stays whole", () => {
  const changes = ruleChanges(pine, pine.replace("The second ends the stay.", "The third ends the stay."), null);
  assert(
    changes.some((change) => /noise|complaint/i.test(change.before) && /third ends/.test(change.after)),
    JSON.stringify(changes),
  );
  const hours = ruleChanges(
    "## Pool\nOpen until 10 p.m. Sunday to Thursday.\n",
    "## Pool\nOpen until 9 p.m. Sunday to Thursday.\n",
    null,
  );
  assert(
    hours.some((change) => change.before.includes("Sunday to Thursday") && change.after.includes("Sunday to Thursday")),
  );
});

test("a table row retains its subject, including when two rows exchange their values", () => {
  const table = (pool: string, gym: string) =>
    `## Hours\n\n| Place | Closes |\n|---|---|\n| Pool | ${pool} |\n| Gym | ${gym} |\n`;
  const changes = ruleChanges(table("8 PM", "11 PM"), table("11 PM", "8 PM"), null);
  assert.equal(changes.length, 2);
  assert(changes.every((change) => /Pool|Gym/.test(change.before) && /Pool|Gym/.test(change.after)));
  const added = ruleChanges("## Fees\n", "## Fees\n\n| Item | Fee |\n|---|---|\n| Animal | $40 |\n", null);
  assert.equal(added.length, 1);
  assert(added[0].after.includes("Animal") && added[0].after.includes("$40"));
});

test("currency, permission symbols and striking out a rule change the comparison key", () => {
  assert.notEqual(ruleKey("$18"), ruleKey("€18"));
  assert.notEqual(ruleKey("✅ Barbecue"), ruleKey("❌ Barbecue"));
  assert(ruleChanges("Pool open until 10 PM.", "~~Pool open until 10 PM.~~", null).length);
});

test("a quarter of the words and a generic short prohibition do not pair unrelated rules", () => {
  for (const [before, after] of [
    ["Quiet hours begin at ten every night.", "Pets must be registered by ten every day."],
    ["No smoking.", "No candles on the balcony."],
  ]) {
    const changes = ruleChanges(`## House\n${before}`, `## House\n${after}`, null);
    assert.equal(changes.length, 2, JSON.stringify(changes));
    assert(changes.every((change) => !change.before || !change.after));
  }
});

test("the copied text keeps Before and Now in order and omits only the dismissed edit", () => {
  const changes = reviewedChanges(
    "## House\nThe fee is $18 per night.\n\nCheck-in opens at 4 PM.",
    "## House\nThe fee is $25 per night.\n\nCheck-in opens at 5 PM.",
    null,
  );
  const fee = changes.find((change) => change.before.includes("$18"))!;
  assert(fee);
  assert(
    changeParagraphs([fee]).join("\n").includes("Before: The fee is $18 per night.\nNow: The fee is $25 per night."),
  );
  fee.suppressed = true;
  const text = changeParagraphs(changes).join("\n");
  assert(!text.includes("$18") && !text.includes("$25"));
  assert(text.includes("4 PM") && text.includes("5 PM"));
});

test("context for an edited dependent sentence never repeats an edit the desk dismissed", () => {
  const changes = reviewedChanges(
    "## Noise\n- A noise complaint costs $18. The second ends the stay.\n",
    "## Noise\n- A noise complaint costs $25. The third ends the stay.\n",
    null,
  );
  const fee = changes.find((change) => change.unit.after.includes("$ 25"))!;
  assert(fee);
  fee.suppressed = true;
  const text = changeParagraphs(changes).join("\n");
  assert(text.includes("third ends"), text);
  assert(!text.includes("$18") && !text.includes("$25"), text);
});

test("equal words added at the roof and office both remain in the message, and both removals do too", () => {
  const before = "## Amenities\n- The roof closes at 10 PM.\n\n## Office\n";
  const after = "## Amenities\n- The roof closes at 10 PM. Closed on Mondays.\n\n## Office\n- Closed on Mondays.\n";
  for (const [was, now] of [
    [before, after],
    [after, before],
  ]) {
    const changes = reviewedChanges(was, now, null);
    assert.equal(changes.length, 2);
    const message = changeParagraphs(changes).join("\n");
    assert(message.includes("Office"), message);
    assert(message.includes("roof"), message);
    assert.equal((message.match(/Closed on Mondays/g) ?? []).length, 2, message);
  }
});

test("two edited sentences sharing the same displayed context do not repeat the price", () => {
  const changes = reviewedChanges(
    "## Noise\n- A noise complaint costs $18. The second ends the stay.\n",
    "## Noise\n- A noise complaint costs $25. The third ends the stay.\n",
    null,
  );
  const message = changeParagraphs(changes).join("\n");
  assert.equal((message.match(/\$25/g) ?? []).length, 1, message);
  assert(message.includes("third ends"), message);
});

test("a partial removal keeps its context and identifies only the removed words for every message", () => {
  for (const [page, removed, remains] of [
    [
      pine,
      "If you arrive before that, you can leave your bags with the concierge, who is on site from 7:00 AM to 11:00 PM.",
      "Check-in is from 3:00 PM.",
    ],
    [harbor, "It stops working at check-out time.", "Your door code arrives by SMS two hours before check-in."],
    [
      pine,
      "Instead, damage found at check-out is charged to the card on file, with photos sent to you within **48 hours**.",
      "We do not hold a deposit.",
    ],
  ]) {
    assert(page.includes(removed));
    const changes = reviewedChanges(page, page.replace(removed, ""), null);
    assert.equal(changes.length, 1);
    assert(changes[0].before.includes(remains), changes[0].before);
    assert.equal(changes[0].after, remains);
    const full = changeParagraphs(changes).join("\n"),
      link = changeParagraphs(changes, true).join("\n");
    const removedWords = removed.replace(/\*\*/g, "");
    for (const message of [full, link]) {
      assert(message.includes(remains), message);
      assert(message.includes(`Now:\n${remains}`), message);
      assert(message.includes(`It used to say: "${removedWords}"`), message);
      assert.doesNotMatch(message, /[“”·]/);
      assert(!message.includes("Before:"), message);
      assert(message.indexOf("It used to say:") < message.indexOf("Now:"), message);
      assert(!/no longer in the house rules/i.test(message), message);
    }
  }
});

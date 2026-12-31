import { reviewedChanges } from "./comparison-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ruleChanges } from "../src/rule-changes.ts";
import { changeParagraphs } from "../src/store-updates.ts";

test("a clerk keeps both bus departures in force when separate sentences are joined or split", () => {
  const before =
    "## Airport\n- The bus leaves at 7 AM.\n- Seats must be reserved.\n- The bus leaves at 9 AM. The fare is $10.\n";
  const after = "## Airport\n- The bus leaves at 7 AM and 9 AM.\n- Seats must be reserved.\n- The fare is $10.\n";
  for (const [old, current] of [
    [before, after],
    [after, before],
  ]) {
    // The 9 AM departure still runs. The clerk confirms the joined sentence and dismisses the apparent removal.
    const changes = reviewedChanges(old, current, null, (card) => (card.unit.after ? "everybody" : "unchanged"));
    const separate = changes.find((change) => !change.unit.before || !change.unit.after)!;
    assert(separate?.wordingOnly, JSON.stringify(changes));
    for (const linkOnly of [false, true]) {
      const message = changeParagraphs(changes, linkOnly).join("\n");
      assert(!/This line was removed here|Removed from this section|There's a new rule/.test(message), message);
      assert(message.includes("9 AM"), message);
      if (!separate.unit.after) {
        assert(separate.before.includes("The bus leaves at 9 AM."));
        assert(separate.suppressed);
        assert(!message.includes("no longer applies"), message);
        assert(message.includes("The bus leaves at 7 AM and 9 AM."), message);
      }
    }
  }
});

test("a clear removal names the line, and an added sentence still gets a clear new-rule label", () => {
  const before = "## Events\nParties are not allowed.\n";
  const empty = "## Events\n";
  const removed = reviewedChanges(before, empty, null);
  assert.equal(removed[0].wordingOnly, false);
  assert(changeParagraphs(removed).join("\n").includes("One line no longer applies."));
  const added = reviewedChanges(empty, before, null);
  assert.equal(added[0].wordingOnly, false);
  assert(changeParagraphs(added).join("\n").includes("There's a new rule."));
});

test("a renamed fire paragraph keeps its readers when the parking assembly point joins or leaves it", () => {
  const core = "Leave the building in a fire.\n";
  const before = "## Emergencies\n" + core;
  const withPoint = "## In an emergency\n" + core.trimEnd() + " Meet in the parking lot.\n";
  const withoutPoint = "## An emergency\n" + core;
  for (const [old, current] of [
    [before, withPoint],
    [withPoint, withoutPoint],
  ]) {
    const changes = ruleChanges(old, current, { parking: { answer: "no", ask: "", says: "" } });
    assert(
      changes.some((change) => (change.before + change.after).includes("Meet in the parking lot.")),
      JSON.stringify(changes),
    );
  }
});

test("multiple level-one sections keep their histories while a single page title is excluded", () => {
  for (const [before, after] of [
    ["# Gym\nClosed on Fridays.\n# Pool\n\n", "# Gym\n\n# Pool\nClosed on Sundays.\n"],
    ["# House\n## Gym\nClosed on Fridays.\n## Pool\n\n", "# House\n## Gym\n\n## Pool\nClosed on Sundays.\n"],
  ]) {
    const changes = ruleChanges(before, after, null);
    assert.equal(changes.length, 2, JSON.stringify(changes));
    assert(changes.some((change) => change.heading === "Gym" && change.unit.before && !change.unit.after));
    assert(changes.some((change) => change.heading === "Pool" && !change.unit.before && change.unit.after));
  }
});

test("swapping two wings' prices or two facilities' closing days reports both edits in their own place", () => {
  for (const [before, after] of [
    [
      "## Gym\nClosed on Mondays.\n## Pool\nClosed on Tuesdays.\n",
      "## Gym\nClosed on Tuesdays.\n## Pool\nClosed on Mondays.\n",
    ],
    [
      "## West wing\n### Lockers\nA locker costs $5 per day.\n## East wing\n### Lockers\nA locker costs $8 per day.\n",
      "## West wing\n### Lockers\nA locker costs $8 per day.\n## East wing\n### Lockers\nA locker costs $5 per day.\n",
    ],
  ]) {
    const changes = ruleChanges(before, after, null);
    assert.equal(changes.length, 2, JSON.stringify(changes));
    assert(changes.every((change) => change.unit.before && change.unit.after));
  }
});

test("a sentence moving away does not steal the local partner of a reworded neighbouring sentence", () => {
  const before =
    "## West wing\nGuests return keys to the desk.\n\nGuests return towels to the laundry.\n## East wing\n";
  const after = "## West wing\nGuests return towels to the basket.\n## East wing\nGuests return keys to the desk.\n";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2, JSON.stringify(changes));
  const moved = changes.find((c) => c.heading === "East wing")!;
  assert(moved.pending);
  assert.equal(moved.before, "West wing:\nGuests return keys to the desk.");
  assert.equal(moved.after, "East wing:\nGuests return keys to the desk.");
  const local = changes.find((c) => c.heading === "West wing")!;
  assert.equal(local.before, "Guests return towels to the laundry.");
  assert.equal(local.after, "Guests return towels to the basket.");
});

test("identical locker rules keep each wing through single edits, two edits and reversed source order", () => {
  const page = (west: number, east: number, reverse = false) =>
    "# House\n" +
    (reverse
      ? [
          `## East wing\n### Lockers\nA locker costs $${east} per day.\n`,
          `## West wing\n### Lockers\nA locker costs $${west} per day.\n`,
        ]
      : [
          `## West wing\n### Lockers\nA locker costs $${west} per day.\n`,
          `## East wing\n### Lockers\nA locker costs $${east} per day.\n`,
        ]
    ).join("");
  for (const reverse of [false, true]) {
    for (const [west, east] of [
      [6, 5],
      [5, 8],
      [6, 8],
    ]) {
      const changes = ruleChanges(page(5, 5), page(west, east, reverse), null);
      const expected = Number(west !== 5) + Number(east !== 5);
      assert.equal(changes.length, expected, JSON.stringify(changes));
      for (const [wing, price] of [
        ["West", west],
        ["East", east],
      ] as const) {
        if (price === 5) continue;
        const change = changes.find((one) => one.heading === `${wing} wing / Lockers`)!;
        assert(change, JSON.stringify(changes));
        assert.equal(change.before, "A locker costs $5 per day.");
        assert.equal(change.after, `A locker costs $${price} per day.`);
      }
    }
  }
});

test("two wings with the same subheading show each price under its own original heading path", () => {
  const before =
    "# House\n## West wing\n### Lockers\nA locker costs $5 per day.\n## East wing\n### Lockers\nA locker costs $5 per day.\n";
  const after =
    "# House\n## West wing\n### Lockers\nA locker costs $6 per day.\n## East wing\n### Lockers\nA locker costs $8 per day.\n";
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 2);
  for (const [wing, price] of [
    ["West", "$6"],
    ["East", "$8"],
  ]) {
    assert(
      changes.some((change) => change.heading === `${wing} wing / Lockers` && change.after.includes(price)),
      JSON.stringify(changes),
    );
    for (const linkOnly of [false, true]) {
      const message = changeParagraphs(changes, linkOnly).join("\n");
      const source = `From the section "${wing} wing / Lockers"`;
      const part = message.split("House rules\n").find((text) => text.includes(source));
      assert(part?.includes(price) && part.indexOf(price) < part.indexOf(source), message);
    }
  }
});

test("a whole old quote never drops an intervening subject outside the dependency word list", () => {
  for (const [old, current] of [
    [
      "The station shuttle is free. A taxi can be booked at the desk. The fare is $30 per trip.",
      "- The station shuttle is free on Sundays.\n- A taxi can be booked at the desk.",
    ],
    [
      "The sauna is free. The massage room opens at noon. Entry costs $20 per person.",
      "- The sauna is free on Sundays.\n- The massage room opens at noon.",
    ],
    [
      "The front door is open all night. The balcony door opens onto the terrace. Lock it after 10 PM.",
      "- The front door is open until 11 PM.\n- The balcony door opens onto the terrace.",
    ],
  ]) {
    const changes = reviewedChanges(`## Amenities\n- ${old}\n`, `## Amenities\n${current}\n`, null);
    assert.equal(changes.length, 1, JSON.stringify(changes));
    assert.equal(changes[0].before, old);
    for (const linkOnly of [false, true]) {
      const message = changeParagraphs(changes, linkOnly).join("\n");
      assert(message.includes(old), message);
    }
  }
});

test("joining nonadjacent sentences quotes both whole rules without giving the unchanged middle sentence an edit", () => {
  const before = "## Departure\nCheck-out is at 10 AM. Leave both keys on the counter. A missing key costs $60.\n";
  const after = "## Departure\nCheck-out is at 10 AM, and a missing key costs $60. Leave both keys on the counter.\n";
  for (const [old, current] of [
    [before, after],
    [after, before],
  ]) {
    const changes = reviewedChanges(old, current, null);
    assert.equal(changes.length, 1, JSON.stringify(changes));
    assert(changes[0].before.includes(old.split("\n")[1]));
    assert(changes[0].after.includes(current.split("\n")[1]));
    assert(!changes[0].unit.before.includes("leave both keys"));
    assert(!changes[0].unit.after.includes("leave both keys"));
    const message = changeParagraphs(changes, true).join("\n");
    assert(!/removed|new rule/i.test(message), message);
  }
});

test("two subheadings named Hours keep the bicycle room separate from the buffet", () => {
  const page = (bike: string, food: string) =>
    `# House\n## Amenities\n### Bicycle room\n#### Hours\n${bike}\n## Food\n### Breakfast buffet\n#### Hours\n${food}\n`;
  const changes = ruleChanges(page("Closed on Fridays.", ""), page("", "Closed on Sundays."), null);
  assert.equal(changes.length, 2, JSON.stringify(changes));
  assert(changes.some(({ unit }) => unit.before && !unit.after));
  assert(changes.some(({ unit }) => !unit.before && unit.after));
  assert.notEqual(changes[0].unit.place, changes[1].unit.place);
});

test("a changed pool hour and a removed gym closing time preserve the intervening gym subject", () => {
  const old = "The pool closes at 9 PM. The gym opens at 8 AM. It closes at 6 PM.";
  const now = "The pool closes at 10 PM. The gym opens at 8 AM.";
  const changes = reviewedChanges(`## Wellness\n- ${old}\n`, `## Wellness\n- ${now}\n`, null);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].before, old);
  assert.equal(changes[0].after, now);
  assert(changeParagraphs(changes, true).join("\n").includes(`"${old}"`));
});

test("a folded parking removal keeps its fire paragraph's readers", () => {
  const before =
    "## Emergencies\nLeave the building in a fire. The garage siren means drive out. Drivers meet in the parking lot.\n";
  const after = "## Emergencies\nLeave the building in a fire. The garage siren means drive out at once.\n";
  const changes = ruleChanges(before, after, { parking: { answer: "no", ask: "", says: "" } });
  assert(
    changes.some((change) => change.after.includes("siren")),
    JSON.stringify(changes),
  );
});

test("two edited sentences and a removed neighbour keep both source quotes even when the message repeats an edit", () => {
  const before = "## Wellness\nThe pool opens at 8 AM. The gym opens at 9 AM. Lockers need a coin.\n";
  const after = "## Wellness\nThe pool opens at 10 AM. The gym opens at 11 AM.\n";
  for (const linkOnly of [false, true]) {
    const message = changeParagraphs(reviewedChanges(before, after, null), linkOnly).join("\n");
    assert(message.includes("The pool opens at 10 AM. The gym opens at 11 AM."), message);
    assert(message.includes("The pool opens at 8 AM. The gym opens at 9 AM. Lockers need a coin."), message);
  }
});

test("whole quotes retain moved subjects and unchanged pairs exactly as they stood", () => {
  const before =
    "## Wellness\n- The pool closes at 9 PM. The gym opens at 8 AM. It closes at 6 PM. Lockers need a coin.\n- Bring soap.\n";
  for (const movePair of [false, true]) {
    const after = `## Wellness\n- The pool closes at 10 PM.\n- Bring soap. The gym opens at 8 AM.${movePair ? " It closes at 6 PM." : ""}\n`;
    const changes = ruleChanges(before, after, null);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].before, before.split("\n")[1].slice(2));
    assert(!changes[0].before.includes("The pool closes at 9 PM. It closes at 6 PM."));
    assert(!changes[0].unit.before.includes("the gym opens"));
    assert(!changes[0].unit.after.includes("the gym opens"));
  }
});

test("joining or splitting the first and third bullets never calls their existing words gone or new", () => {
  const before = "## Wellness\n- The pool closes at 9 PM.\n- Bring soap.\n- Lockers need a coin.\n";
  const after = "## Wellness\n- The pool closes at 9 PM, and lockers need a coin.\n- Bring soap.\n";
  for (const [old, current] of [
    [before, after],
    [after, before],
  ]) {
    const changes = reviewedChanges(old, current, null);
    assert.equal(changes.length, 1, JSON.stringify(changes));
    for (const link of [false, true]) {
      const message = changeParagraphs(changes, link).join("\n");
      assert(!/removed|new rule/i.test(message), message);
      assert(message.includes("lockers need a coin") || message.includes("Lockers need a coin"), message);
    }
  }
});

test("a moved roof keeps its earlier readers when folded before or after a changed occupancy sentence", () => {
  const before = readFileSync("rules/house-rules-harbor-lofts.md", "utf8");
  const roof = "- The roof terrace closes at **10:00 PM** and has no lighting after that.\n";
  const occupancy =
    "- The maximum occupancy printed on your booking is the legal maximum for the unit, including children.\n";
  const moved = roof.trim().replace(/^- /, "").replace("10:00", "9:00");
  const changed = occupancy.trim().replace(/^- /, "").replace("children.", "children and infants.");
  for (const text of [`${moved} ${changed}`, `${changed} ${moved}`]) {
    const after = before.replace(roof, "").replace(occupancy, `- ${text}\n`);
    const changes = reviewedChanges(
      before,
      after,
      { visitors: { answer: "no", ask: "", says: "" } },
      "visitors",
      "everybody",
    );
    const message = changeParagraphs(changes).join("\n");
    assert(message.includes("9:00 PM"), message);
  }
});

test("a moved roof keeps its readers even when its old wording was folded into another changed group", () => {
  const before =
    "## Amenities\n- The roof closes at 10 PM. Entry is through the west stairs.\n## Guests and visitors\n- Only named guests may stay.\n";
  const after =
    "## Amenities\n- Entry is through the east stairs.\n## Guests and visitors\n- Only named guests and infants may stay. The roof closes at 9 PM.\n";
  const changes = reviewedChanges(
    before,
    after,
    { visitors: { answer: "no", ask: "", says: "" } },
    "visitors",
    "everybody",
  );
  const message = changeParagraphs(changes).join("\n");
  assert(message.includes("9 PM"), message);
});

test("earlier wording keeps the whole old group when an edited gym sentence sat between its neighbours", () => {
  const old = "The pool is open all night. The gym opens at 8 AM. It closes at 6 PM.";
  const before = `## Wellness\n- ${old}\n`;
  const after = "## Wellness\n- The gym opens at 9 AM.\n";
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 1);
  const link = changeParagraphs(changes, true).join("\n");
  assert(link.includes(`Earlier wording\n"${old}"`), link);
  assert(!link.includes("The pool is open all night. It closes at 6 PM."), link);
});

test("removing Bicycle room and adding Breakfast buffet never gives the buffet the bicycle room's history", () => {
  const before = "## Bicycle room\n- Closed on Fridays.\n";
  const after = "## Breakfast buffet\n- Closed on Sundays.\n";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2, JSON.stringify(changes));
  assert(changes.some((change) => change.heading === "Bicycle room" && !change.unit.after));
  assert(changes.some((change) => change.heading === "Breakfast buffet" && !change.unit.before));
});

test("a renamed parking heading with a new price still reaches drivers and unknown plans", () => {
  const before = "## Parking\n- Parking costs $18 per night.\n";
  const after = "## Cars\n- Parking costs $25 per night.\n";
  for (const answer of ["yes", "unsure"] as const) {
    const changes = reviewedChanges(before, after, { parking: { answer, ask: "", says: "" } }, "parking");
    assert(
      changes.some((change) => change.after.includes("$25")),
      JSON.stringify(changes),
    );
  }
  assert(reviewedChanges(before, after, null, "parking").some((change) => change.after.includes("$25")));
  assert.equal(reviewedChanges(before, after, { parking: { answer: "no", ask: "", says: "" } }, "parking").length, 0);
});

test("a moved and reworded roof closing rule still tells a guest without visitors the current hour", () => {
  const before = readFileSync("rules/house-rules-harbor-lofts.md", "utf8");
  const roof = "- The roof terrace closes at **10:00 PM** and has no lighting after that.\n";
  assert(before.includes(roof));
  const after = before
    .replace(roof, "")
    .replace("## Guests and visitors\n", "## Guests and visitors\n" + roof.replace("10:00", "9:00"));
  const stay = Object.fromEntries(
    ["parking", "pets", "visitors", "check-in"].map((id) => [id, { answer: "no" as const, ask: "", says: "" }]),
  );
  const message = changeParagraphs(reviewedChanges(before, after, stay)).join("\n");
  assert.match(message, /9:00 PM/, message);
});

test("a moved roof sentence keeps its old readers even when it joins an existing visitors paragraph", () => {
  const before = readFileSync("rules/house-rules-harbor-lofts.md", "utf8");
  const roof = "- The roof terrace closes at **10:00 PM** and has no lighting after that.\n";
  const after = before
    .replace(roof, "")
    .replace(
      "- Visitors are welcome between",
      "- " + roof.trim().replace(/^- /, "").replace("10:00", "9:00") + " Visitors are welcome between",
    );
  const changes = reviewedChanges(
    before,
    after,
    { visitors: { answer: "no", ask: "", says: "" } },
    "visitors",
    "everybody",
  );
  assert.match(changeParagraphs(changes).join("\n"), /9:00 PM/);
});

test("a surviving Office and a new Parcel room keep separate closures instead of a guessed heading rename", () => {
  const before = "## Office\n- The office is on the ground floor.\n- Closed on Tuesdays.\n";
  const after = "## Office\n- The office is on the ground floor.\n## Parcel room\n- Closed on Wednesdays.\n";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2, JSON.stringify(changes));
  assert(changes.some((change) => change.heading === "Office" && change.unit.before && !change.unit.after));
  assert(changes.some((change) => change.heading === "Parcel room" && !change.unit.before && change.unit.after));
});

test("a removed Office section does not give its hours to a Parcel room that already existed", () => {
  const before = "## Office\n- Closed on Tuesdays.\n## Parcel room\n- Collect parcels at the desk.\n";
  const after = "## Parcel room\n- Collect parcels at the desk.\n- Closed on Wednesdays.\n";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2, JSON.stringify(changes));
  assert(changes.some((change) => change.heading === "Office" && !change.after));
  assert(changes.some((change) => change.heading === "Parcel room" && !change.before));
});

test("a renamed roof heading with a changed closing hour keeps the two headings separate", () => {
  const before = "## Terrace\n- The roof terrace closes at 10 PM and has no lighting after that.\n";
  const after = before.replace("## Terrace", "## Roof terrace").replace("10 PM", "9 PM");
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2);
  assert(changes.some((change) => change.heading === "Terrace" && change.before.includes("10 PM")));
  assert(changes.some((change) => change.heading === "Roof terrace" && change.after.includes("9 PM")));
});

test("a reworded bullet closure keeps its roof subject for link recipients, finished guests and the desk", () => {
  const before = "## Amenities\n- The gym opens at 6 AM.\n- The roof terrace closes at 10 PM. Closed on Mondays.\n";
  const after = before.replace("Closed on Mondays.", "Closed on Tuesdays.");
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 1);
  assert(changes[0].before.includes("The roof terrace closes at 10 PM."));
  assert(changes[0].after.includes("The roof terrace closes at 10 PM."));
  const link = changeParagraphs(changes, true).join("\n");
  assert(link.includes("roof terrace") && link.includes("Closed on Tuesdays."), link);
  assert(!link.includes("Before:") && !link.includes("gym"), link);
});

test("a link recipient hears a local removal without saying the equal roof rule is gone", () => {
  const before =
    "## Amenities\n- The gym opens at 6 AM. Closed on Mondays.\n- The roof closes at 10 PM. Closed on Mondays.\n";
  const after = before.replace("The gym opens at 6 AM. Closed on Mondays.", "The gym opens at 6 AM.");
  for (const linkOnly of [false, true]) {
    const text = changeParagraphs(reviewedChanges(before, after, null), linkOnly).join("\n");
    assert(text.includes("The gym opens at 6 AM."), text);
    assert(text.includes('It used to say: "Closed on Mondays."'), text);
    assert(!text.includes("no longer in the house rules"), text);
    assert(!text.includes("roof"), text);
  }
});

test("joining two fire sentences keeps both in the change instead of saying the elevator rule was removed", () => {
  const before =
    "## Emergencies\n- Fire exits are at both ends of every hallway. Do not use the elevator during a fire alarm.\n";
  const after = before.replace("hallway. Do", "hallway, and do");
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 1);
  assert(changes[0].unit.before.includes("do not use") && changes[0].unit.after.includes("do not use"));
  for (const link of [false, true]) {
    const text = changeParagraphs(changes, link).join("\n");
    assert(!text.includes("removed") && !text.includes("Removed") && !text.includes("new rule"), text);
  }
});

test("splitting a parking sentence does not announce its existing second half as a new rule", () => {
  const before = "## Parking\n- A space costs $18 per night; it is not included in the reservation.\n";
  const after = before.replace("; it", ". It");
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 1);
  assert(changes[0].unit.before && changes[0].unit.after);
  assert(changes[0].after.includes("It is not included"));
  assert(!changeParagraphs(changes).join("\n").includes("new rule"));
});

test("a folded gym neighbour remains in the old copy and is identified as earlier wording for link recipients", () => {
  const before = "## Amenities\n- Visitors may use the pool. Visitors may not use the gym.\n";
  const after = "## Amenities\n- Visitors may use the pool until 9 PM.\n";
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 1);
  const full = changeParagraphs(changes).join("\n"),
    link = changeParagraphs(changes, true).join("\n");
  assert(full.includes("Before:") && full.includes("Now:") && full.includes("Visitors may not use the gym."), full);
  assert(link.includes('Earlier wording\n"Visitors may use the pool. Visitors may not use the gym."'), link);
  assert(link.includes("Visitors may use the pool until 9 PM."), link);
  assert(!link.includes("Before:") && !/removed/i.test(link), link);
});

test("removing the general rule is still reported when its unchanged holiday exception contains every word", () => {
  const before = "## Arrival\n- Check-in opens at 4 PM. On holidays check-in opens at 4 PM.\n";
  const after = "## Arrival\n- On holidays check-in opens at 4 PM.\n";
  for (const link of [false, true]) {
    const text = changeParagraphs(reviewedChanges(before, after, null), link).join("\n");
    assert(text.includes('One line no longer applies. It used to say: "Check-in opens at 4 PM."'), text);
    assert(!text.includes("On holidays"), text);
  }
});

test("folding a repeated neighbour before a changed sentence keeps an Everybody press tied to its anchor", () => {
  const before =
    "## Amenities\n- Access is through the west stairs. The roof closes at 10 PM.\n- The gym opens at 6 AM. Closed on Mondays.\n";
  const withNeighbour = before.replace("The roof closes", "Closed on Mondays. The roof closes");
  const after = withNeighbour.replace("roof closes at 10", "roof closes at 9");
  const first = ruleChanges(before, after, null).find((change) => change.unit.before.includes("roof closes"))!;
  assert.equal(first.unit.place, "amenities");
  const press = {
    ...first.unit,
    id: "everyone",
    edit: first.id,
    audience: "everybody" as const,
    readers: "everybody" as const,
  };
  const same = ruleChanges(withNeighbour, after, null, [press]).find((change) =>
    change.unit.before.includes("roof closes"),
  )!;
  assert.equal(same.decision?.id, press.id);
  assert(!same.pending);
  assert(changeParagraphs([same]).join("\n").includes("9 PM"));
  const unrelated = ruleChanges(withNeighbour, withNeighbour.replace("gym opens at 6", "gym opens at 7"), null, [
    press,
  ]);
  assert.equal(unrelated.length, 1);
  assert(unrelated[0].pending);
});

test("a pedestrian hears when the fire rule's parking assembly point is removed", () => {
  const before = "## Emergencies\n- In a fire, leave by the stairs. Meet in the parking lot.\n";
  const after = before.replace(" Meet in the parking lot.", "");
  const changes = ruleChanges(before, after, { parking: { answer: "no", ask: "", says: "" } });
  assert(
    changes.some((change) => change.before.includes("Meet in the parking lot.")),
    JSON.stringify(changes),
  );
});

test("a removed general bed rule keeps its own readers beside a parking sentence", () => {
  const before = "## Departure\n- Strip the beds before you go. Leave your parking tag at the desk.\n";
  const after = before.replace("Strip the beds before you go. ", "");
  const changes = ruleChanges(before, after, { parking: { answer: "no", ask: "", says: "" } });
  assert(
    changes.some((change) => change.before.includes("Strip the beds before you go.")),
    JSON.stringify(changes),
  );
});

test("a roof removal and an Office addition keep their own headings in the draft", () => {
  const before =
    "## Roof terrace\n- Access is through the west stairs.\n- Closed on Mondays.\n## Office\n- The office is on the ground floor.\n";
  const after = before.replace("- Closed on Mondays.\n", "") + "- Closed on Tuesdays.\n";
  const changes = reviewedChanges(before, after, null);
  assert.equal(changes.length, 2, JSON.stringify(changes));
  const message = changeParagraphs(changes).join("\n");
  assert(message.includes("Roof terrace") && message.includes("Office"), message);
  assert(!changes.some((change) => change.before.includes("Mondays") && change.after.includes("Tuesdays")));
});

test("a table's two facilities retain their own hours when its rows move and both hours change", () => {
  const before = "## Hours\n\n| Place | Closes |\n|---|---|\n| Pool | 8 PM |\n| Gym | 11 PM |\n";
  const after = "## Hours\n\n| Place | Closes |\n|---|---|\n| Gym | 8 PM |\n| Pool | 11 PM |\n";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2);
  for (const place of ["Gym", "Pool"]) {
    const change = changes.find((change) => change.before.includes(place))!;
    assert(change.after.includes(place), JSON.stringify(change));
  }
});

test("an addition keeps the old paragraph's readers when a neighbouring sentence changes too", () => {
  const before = "## Safety\nThe fire exit is beside the front desk.\n";
  const after = "## Safety\nThe fire exit is beside the parking lot. Go there when the alarm sounds.\n";
  const stay = Object.fromEntries(
    ["parking", "pets", "visitors", "check-in"].map((id) => [id, { answer: "no" as const, ask: "", says: "" }]),
  );
  const changes = ruleChanges(before, after, stay);
  assert(
    changes.some((change) => change.after.includes("Go there when the alarm sounds.")),
    JSON.stringify(changes),
  );
});

test("a removed table row never pairs with a newly added row with another subject", () => {
  const before = "## Fees\n\n| Item | Fee |\n|---|---|\n| Late check-out | $0 |\n";
  const after = "## Fees\n\n| Item | Fee |\n|---|---|\n| Crib | $5 |\n";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 2);
  assert(changes.some(({ unit }) => !unit.after && unit.before.includes("late check")));
  assert(changes.some(({ unit }) => !unit.before && unit.after.includes("crib")));
});

test("a moved car sentence does not take a new towels rule away from a pedestrian", () => {
  const before = "## Parking\n- A car parked in the garage without a booking is towed.\n";
  const after =
    "## Parking\n\n## House\n- Towels are changed on Fridays. A car parked in the garage without a booking is towed.\n";
  const stay = Object.fromEntries(
    ["parking", "pets", "visitors", "check-in"].map((id) => [id, { answer: "no" as const, ask: "", says: "" }]),
  );
  const changes = ruleChanges(before, after, stay);
  assert(
    changes.some((change) => change.after.includes("Towels are changed on Fridays.")),
    JSON.stringify(changes),
  );
});

test("today's roof edit has one identity for guests whose earlier pages have different duplicate counts", () => {
  const ann =
    "## Amenities\n- The gym opens at 6 AM. Closed on Mondays.\n- The roof closes at 10 PM. Closed on Mondays.\n";
  const ben = ann.replace("The gym opens at 6 AM. Closed on Mondays.", "The gym opens at 6 AM.");
  const today = ben.replace("Closed on Mondays.", "Closed on Tuesdays.");
  const own = (page: string) => ruleChanges(page, today, null).find((change) => change.after.includes("Tuesdays"))!;
  assert.equal(own(ann).id, own(ben).id);
});

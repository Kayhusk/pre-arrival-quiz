import { test } from "node:test";
import assert from "node:assert/strict";
import { isDue, ruleChanges, ruleKey, type RuleDecision } from "../src/rule-changes.ts";
import { changeParagraphs, changeText } from "../src/store-updates.ts";
import { Store } from "../src/store.ts";
import { readRules } from "../src/rules.ts";
import { addDays, dayInZone } from "../src/dates.ts";

for (const [before, after, words] of [
  ["- Dogs are not allowed.\n  - Guide dogs need papers.", "- Dogs are allowed.", "Dogs are allowed."],
  ["Storing a bike costs $18 per night:\n\n- Ask at the desk.", "Storing a bike costs $40 per night:", "$40"],
  ["Pets are welcome:\n- Ask at the desk.", "Pets are banned.", "Pets are banned."],
])
  test(`rewriting a parent while its last child goes still shows the new words: ${words}`, () => {
    const changes = ruleChanges("## House\n" + before, "## House\n" + after, null);
    assert(
      changes.some((c) => c.unit.after && c.after.includes(words)),
      JSON.stringify(changes),
    );
    assert(changes.some((c) => c.unit.before && c.before.includes(before.split("\n")[0].replace(/^- /, ""))));
  });

test("a second-car price follows observed heading changes, not a similar fee in another section", () => {
  const before = "## Cars\nA second car costs $12 per night.";
  const priced = before.replace("$12", "$15");
  const renamed = priced.replace("Cars", "Parking");
  const today = renamed.replace("Parking", "Garage");
  const [seed] = ruleChanges("", before, null);
  const readers: RuleDecision = {
    ...seed.unit,
    id: "sample",
    edit: seed.id,
    by: "sample",
    audience: "second-car",
    readers: "second-car",
  };
  const changes = ruleChanges(before, today, null, [readers], true, [today, renamed, priced, before]);
  assert.equal(changes.length, 1);
  assert(isDue(changes[0]));
  assert.deepEqual(changes[0].topics, ["second-car"]);
  const text = changeParagraphs(changes).join("\n");
  assert.match(text, /Before:[^]*\$12[^]*Now:[^]*\$15/);
  assert.doesNotMatch(text, /no longer applies/);
  const pool = "## Pool\nEntry costs $12.";
  const gym = "## Gym\nEntry costs $15.";
  const independent = ruleChanges(pool, gym, null, [], true, [gym, pool + "\n## Arrival\nRing twice.", pool]);
  assert(!independent.some((c) => c.before.includes("$12") && c.after.includes("$15")));
});

test("a sentence before an introduction remains a rule when it is removed", () => {
  const before = "## Garden\nThe dog run is closed this week. Bring these:\n- A lead\n- Water\n";
  const after = "## Garden\nBring these:\n- A lead\n- Water\n";
  const changes = ruleChanges(before, after, null);
  assert(changes.some((c) => c.unit.before.includes(ruleKey("The dog run is closed this week."))));
});

test("a replaced fee stays under Before and standing key instructions are never removed", () => {
  const old =
    "## Arrival\nCheck-in is from 3 PM. A missing key costs $60 and forces a lock change. Leave both keys on the kitchen counter and pull the door closed.\n";
  const current =
    old.replace("A missing key costs $60 and forces a lock change.", "Fees at check-out:") +
    "\n- Missing key: $90\n- Lock change: $40\n";
  const changes = ruleChanges(old, current, null);
  assert(changes.some((c) => c.unit.before.includes(ruleKey("A missing key costs $60 and forces a lock change."))));
  for (const words of ["$90", "$40"]) assert(changes.some((c) => c.unit.after && c.after.includes(words)));
  assert(
    !changes.some(
      (c) =>
        !c.unit.after &&
        c.unit.before.includes(ruleKey("Leave both keys on the kitchen counter and pull the door closed.")),
    ),
  );
});

test("a removal waits for every undecided replacement in its section", () => {
  const old = "## Departure\nA missing key costs $60. Leave both keys on the counter.\n";
  const current =
    "## Departure\nLeave both keys on the counter.\n\n| Item | Fee |\n| --- | --- |\n| Missing key | $90 |\n";
  const changes = ruleChanges(old, current, null);
  const gone = changes.find((c) => !c.unit.after)!;
  assert(gone);
  const choice: RuleDecision = {
    ...gone.unit,
    edit: gone.id,
    id: "choice",
    audience: "everybody",
    readers: "everybody",
  };
  const chosen = ruleChanges(old, current, null, [choice]);
  assert(chosen.some((c) => c.pending));
  assert(!chosen.some((c) => c.id === gone.id && isDue(c)), JSON.stringify(chosen));
});

test("a first choice on a price introduction belongs to the line in both directions", () => {
  const page = (price: number) =>
    `## Garage\nA spot costs $${price} per night:\n\n- Ask at the desk.\n- Leave the key.\n`;
  const first = ruleChanges(page(18), page(25), null);
  assert.equal(first.filter((c) => c.pending).length, 1);
  const change = first.find((c) => c.pending)!;
  const choice: RuleDecision = {
    ...change.unit,
    edit: change.id,
    id: "choice",
    audience: "parking",
    readers: "parking",
  };
  for (const [before, after] of [
    [25, 18],
    [18, 40],
    [40, 25],
  ]) {
    const changes = ruleChanges(page(before), page(after), null, [choice]);
    assert.equal(changes.filter((c) => c.pending).length, 0);
    assert(changes.some((c) => c.currentAudience === "parking" && c.after.includes(`$${after}`)));
  }
});

test("identical words under opposite labels keep distinct reader choices", () => {
  const old = "## House\nAllowed outside:\n- Candles\n\nNot allowed inside:\n- Candles\n";
  const additions = ruleChanges("", old, null).filter((c) => c.unit.after === "candles");
  assert.equal(additions.length, 2);
  assert.notEqual(additions[0].id, additions[1].id);
  const current = old.replace("Allowed outside:\n- Candles\n", "Allowed outside:\n");
  const gone = ruleChanges(old, current, null).filter((c) => !c.unit.after && c.unit.before === "candles");
  assert.equal(gone.length, 1);
  assert.match(gone[0].before, /Allowed outside/);
  assert.doesNotMatch(gone[0].before, /Not allowed inside/);
});

test("a parent quoted by its changed child is sent once", () => {
  const old = "## Garage\n- Parking costs $18.\n  - A second car costs $18.\n";
  const current = old.replaceAll("$18", "$25");
  const choices = ruleChanges("", old, null).map((c) => ({
    ...c.unit,
    id: c.id,
    edit: c.id,
    readers: "parking" as const,
    audience: "parking" as const,
  }));
  const text = changeParagraphs(ruleChanges(old, current, null, choices)).join("\n");
  assert.equal(text.split("Parking costs $25.").length - 1, 1);
  assert(text.includes("A second car costs $25."));
});

for (const [old, current, remains] of [
  ["Lighting rules:\n- Keep flames outside.", "- Keep flames outside.", "Keep flames outside."],
  ["- Only in summer.\n  - Keep the gate locked.", "- Keep the gate locked.", "Keep the gate locked."],
])
  test(`removing an introduction never calls its surviving child gone: ${remains}`, () => {
    const changes = ruleChanges("## House\n" + old, "## House\n" + current, null);
    const gone = changes.find((c) => !c.unit.after)!;
    assert(gone);
    const message = changeText(gone, false);
    const removed = /It used to say: "([^"]*)"/.exec(message)?.[1];
    if (removed) assert(!removed.includes(remains), message);
    else assert.match(message, /Before:[\s\S]*Now:/);
    assert(
      changes.some((c) => c.after.includes(remains)),
      "the standing rule is shown as current context",
    );
  });

test("a changed parent cannot hide a child moved under the opposite instruction", () => {
  const old = "## House\nAllowed here:\n- Candles\n- Matches\n\nForbidden here:\n- Torches\n";
  const current = "## House\nAllowed outside:\n- Matches\n\nForbidden here:\n- Torches\n- Candles\n";
  const changes = ruleChanges(old, current, null);
  assert(
    changes.some((c) => c.after.includes("Forbidden here:\n- Candles")),
    JSON.stringify(changes),
  );
});

test("renaming a section cannot release its removal before its replacement is decided", () => {
  const old = "## Extras\n- Helmets cost $5.\n- Boots available upstairs.\n- Bags stay outside.\n";
  const current = old.replace("Extras", "Equipment").replace("$5", "$8");
  const changes = ruleChanges(old, current, null);
  const gone = changes.find((c) => !c.unit.after)!;
  assert(gone);
  const choice: RuleDecision = {
    ...gone.unit,
    edit: gone.id,
    id: "choice",
    audience: "everybody",
    readers: "everybody",
  };
  const result = ruleChanges(old, current, null, [choice]);
  assert(result.some((c) => c.pending));
  assert(!result.some((c) => c.id === gone.id && isDue(c)));
});

test("deleting one label shows the instruction that now applies to its children", () => {
  const old = "## Balcony\nNot allowed outside:\n- Wet towels\n\nAllowed outside:\n- Charcoal grills\n";
  const current = old.replace("Allowed outside:\n", "");
  const changes = ruleChanges(old, current, null);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].after, "Not allowed outside:\n- Charcoal grills");
  assert.match(changeText(changes[0], false), /Now:\nNot allowed outside:\n- Charcoal grills/);
});

test("a waiting removal survives sending the rest and follows a replacement question", async () => {
  const building = "harbor-lofts";
  let page = "## Pets\nPets are not allowed.\n";
  const store = new Store("memory://", (id) => (id === building ? page : readRules(id)));
  try {
    await store.init({ loadCheckedQuizzes: async () => [] });
    const arrival = await store.createArrival({
      buildingId: building,
      guestName: "Ana",
      arrivalDate: addDays(dayInZone("America/Bogota", store.now()), 1),
    });
    const desk = () => store.deskWithReviews(building);
    const send = async () => {
      const row = (await desk()).rows[0];
      await store.mark(arrival.id, null, "sent", "", row.actions.revision, row.updates!.copy);
    };
    await send();
    page = "## Pets\n\n## Road\nThe road is closed.\n\n## Roof\nThe roof is closed.\n";
    const answer = async (id: string) => {
      const c = (await desk()).reviews.find((c) => c.id === id)!;
      await store.setAudience(building, c.pageHash, c.id, false, "everybody", c.revision);
    };
    const first = await desk();
    const gone = first.reviews.find((c) => !c.unit.after)!;
    const road = first.reviews.find((c) => c.after.includes("road is closed"))!;
    await answer(gone.id);
    await answer(road.id);
    const beforeSend = (await desk()).rows[0];
    assert(beforeSend.message.includes("road is closed"));
    assert(!beforeSend.message.includes("no longer applies"));
    assert(beforeSend.updates!.copy.leftOut?.some((line) => line.before.includes("pets are not allowed")));
    await send();
    const waiting = (await desk()).rows[0];
    assert(waiting.updates!.changes.some((c) => c.unit.before.includes("pets are not allowed") && c.blockedBy?.length));
    page = page.replace("The roof is closed.", "The roof opens at noon.");
    const seen = new Set<string>();
    for (;;) {
      const c = (await desk()).reviews.find((c) => c.pending);
      if (!c) break;
      const key = c.id + c.revision;
      assert(!seen.has(key), "every question can be settled");
      seen.add(key);
      await answer(c.id);
    }
    const ready = (await desk()).rows[0];
    assert.notEqual(ready.messageState, "held");
    assert(ready.message.includes("no longer applies"));
    assert(ready.message.includes("Pets are not allowed."));
    assert(ready.message.includes("roof opens at noon"));
    assert(!ready.message.includes("road is closed"));
    assert(!ready.message.includes("roof is closed"));
  } finally {
    await store.close();
  }
});

for (const shape of ["two sentences before a list", "a renamed heading"])
  test(`a pedestrian's old page cannot reopen a known price: ${shape}`, async () => {
    const building = "harbor-lofts";
    let page = readRules(building);
    const store = new Store("memory://", (id) => (id === building ? page : readRules(id)));
    try {
      await store.init();
      const ids = new Map<string, { arrival: string; attempt: string }>();
      for (const [name, parking] of [
        ["Sam", "yes"],
        ["Mia", "no"],
      ]) {
        const arrival = await store.createArrival({
          buildingId: building,
          guestName: name,
          arrivalDate: addDays(dayInZone("America/Bogota", store.now()), 1),
        });
        let attempt = await store.start(arrival.token);
        attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, {
          parking,
          pets: "no",
          visitors: "no",
          "check-in": "no",
        });
        const quiz = await store.quiz(attempt.quizId);
        attempt = await store.save(
          arrival.token,
          attempt.id,
          attempt.revision,
          Object.fromEntries(quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }])),
        );
        await store.submit(arrival.token, attempt.id, attempt.revision);
        ids.set(name, { arrival: arrival.id, attempt: attempt.id });
      }
      const desk = () => store.deskWithReviews(building);
      const send = async (name: string) => {
        const id = ids.get(name)!;
        const row = (await desk()).rows.find((r) => r.arrival.id === id.arrival)!;
        await store.mark(id.arrival, id.attempt, "sent", "", row.actions.revision, row.updates!.copy);
      };
      for (const name of ids.keys()) await send(name);
      const answer = async () => {
        for (;;) {
          const c = (await desk()).reviews.find((c) => c.pending);
          if (!c) return;
          await store.setAudience(building, c.pageHash, c.id, false, "parking", c.revision);
        }
      };
      page +=
        shape === "a renamed heading"
          ? "\n## Extras\n### Parking at $18 per night\n- Level B1\n- Booked ahead\n"
          : "\n## Extras\nA garage space costs $18 per night. Please note:\n\n- Level B1\n";
      await answer();
      await send("Sam");
      if (shape === "a renamed heading") {
        page = page.replace("### Parking at", "### Cars at");
        await answer();
        await send("Sam");
      }
      for (const [from, to] of [
        ["$18", "$25"],
        ["$25", "$18"],
      ]) {
        const prefix = shape === "a renamed heading" ? "at" : "costs";
        page = page.replaceAll(`${prefix} ${from} per night`, `${prefix} ${to} per night`);
        const current = await desk();
        assert.deepEqual(
          current.reviews.filter((c) => c.pending).map((c) => c.after),
          [],
        );
        assert(current.rows.find((r) => r.arrival.guestName === "Sam")!.message.includes(to));
        const mia = current.rows.find((r) => r.arrival.guestName === "Mia")!;
        assert(
          !mia.message.includes(to),
          JSON.stringify({ message: mia.message, stay: mia.attempt?.stay, changes: mia.updates?.changes }),
        );
        await send("Sam");
      }
    } finally {
      await store.close();
    }
  });

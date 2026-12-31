import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayInZone } from "../src/dates.ts";
import { config, getBuilding } from "../src/config.ts";
import { Store } from "../src/store.ts";
import { readRules } from "../src/rules.ts";
import { isDue, ruleChanges } from "../src/rule-changes.ts";
import { changeAudience } from "../src/updates-view.ts";
import { resultPage } from "../src/guest-views.ts";
import { audienceDecisions } from "../src/store-updates.ts";
import { unexplainedPlaces } from "../src/page-checks.ts";
import { onPage } from "../src/evidence.ts";
import { rulesAbout } from "../src/rules-page.ts";
import { reviewPending } from "./desk-fixture.ts";

test("A single replacement in the same bullet stays one decision even with entirely new words", () => {
  const before = readRules("harbor-lofts");
  const ban = "Pets are not allowed, except registered service animals with documentation sent before arrival.";
  for (const now of [
    "Dogs welcome for $30 nightly.",
    "We allow pets for $30 per night.",
    "Animals cost $30 per night.",
  ]) {
    const changes = ruleChanges(before, before.replace(ban, now), null);
    assert.equal(changes.length, 1, now);
    assert.equal(changes[0].before, ban);
    assert.equal(changes[0].after, now);
    assert.equal(changes[0].pending, true);
  }
});

test("Several unmatched lines stay separate and a removal waits for possible replacements", () => {
  const before = "## House\n- Keys by mail.\n- Parking upstairs.\n- Closed Mondays.";
  const after = "## House\n- Arrive before six.\n- Dogs welcome.";
  const changes = ruleChanges(before, after, null);
  assert.equal(changes.length, 5);
  const gone = changes.find((c) => !c.unit.after)!;
  const choice = { ...gone.unit, edit: gone.id, id: "first", audience: "everybody" as const };
  assert(!ruleChanges(before, after, null, [choice]).some(isDue));
  const choices = changes.filter((c) => c.id !== gone.id).map((c) => ({ ...choice, ...c.unit, id: c.id, edit: c.id }));
  assert(ruleChanges(before, after, null, [choice, ...choices]).some((c) => c.id === gone.id && isDue(c)));
});

test("With no guests, a waiting edit keeps its original wording and rejects a second clerk's stale answer", async () => {
  const building = "harbor-lofts",
    original = readRules(building);
  let current = original;
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    const desk = async () => store.deskWithReviews(building);
    assert.deepEqual(await desk(), { rows: [], reviews: [] });
    current = current.replace("must be booked in advance", "must be booked a day ahead");
    const first = (await desk()).reviews[0];
    assert(first.pending);
    assert.equal(first.previousAudience, "parking");
    current = current.replace("$18 per night", "$25 per night");
    const { reviews } = await desk();
    assert.equal(reviews.length, 1);
    const edit = reviews[0];
    assert(edit.pending);
    assert.equal(edit.ruleId, first.ruleId);
    assert.match(edit.before, /booked in advance/);
    assert.match(edit.after, /booked a day ahead/);
    assert.deepEqual(edit.arrivals.everybody, []);
    const pick = (audience: "parking" | "everybody") =>
      store.setAudience(building, edit.pageHash, edit.id, false, audience, edit.revision);
    await pick("parking");
    await assert.rejects(pick("everybody"), { code: "review_changed" });
    const saved = (await desk()).reviews[0];
    assert.equal(saved.currentAudience, "parking");
    assert.equal(saved.decision?.by, null);
    assert(!saved.pending);
    await store.setAudience(building, saved.pageHash, saved.decision!.id, true, "parking", saved.revision);
    assert((await desk()).reviews[0].pending);
  } finally {
    await store.close();
  }
});

test("A rule includes the list introduction, including parent items and bold labels", () => {
  for (const [lead, indent] of [
    ["Never leave these outside overnight:", ""],
    ["**Exceptions:**", ""],
    ["- Never leave these outside overnight:", "  "],
  ]) {
    const old = `## Balcony\n${lead}\n${indent}- Candles\n`;
    const changes = ruleChanges(old, old + indent + "- Wet towels\n", null);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].after, lead.replace(/\*|^- /g, "") + "\n- Wet towels");
  }
});

test("Closed on Mondays follows the facility across headings, lists and paragraphs", () => {
  for (const [old, now] of [
    ["### Gym\nClosed on Mondays.\n### Roof", "### Gym\n### Roof\nClosed on Mondays."],
    [
      "Gym:\n- Towels here.\n- Closed on Mondays.\n\nRoof:\n- Bring a hat.",
      "Gym:\n- Towels here.\n\nRoof:\n- Bring a hat.\n- Closed on Mondays.",
    ],
    ["- Gym. Closed on Mondays.\n- Roof.", "- Gym.\n- Roof. Closed on Mondays."],
  ]) {
    const changes = ruleChanges("## Amenities\n" + old, "## Amenities\n" + now, null);
    assert.equal(changes.length, 1);
    assert(changes[0].pending);
    assert.match(changes[0].before, /Gym.*Closed on Mondays/s);
    assert.match(changes[0].after, /Roof.*Closed on Mondays/s);
  }
});

test("A new heading changes the rule even for a guest who already has the original line", async () => {
  const building = "harbor-lofts";
  let current = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    const ana = await guest(store, "Ana");
    const desk = () => store.deskWithReviews(building);
    current += "\n## Allowed on the roof\n- Charcoal grills\n";
    const addition = (await desk()).reviews[0];
    await store.setAudience(building, addition.pageHash, addition.id, false, "everybody", addition.revision);
    await ana.send();
    const original = (await desk()).rows[0];
    current = current.replace("Allowed on the roof", "Banned on the roof");
    const moved = (await desk()).reviews[0];
    assert.equal(moved.before, "Allowed on the roof:\nCharcoal grills");
    assert.equal(moved.after, "Banned on the roof:\nCharcoal grills");
    assert(moved.pending);
    assert.deepEqual(moved.arrivals.everybody, [ana.arrival.id]);
    assert.deepEqual(changeAudience(moved, [original]).leftOut[0].reasons, ["Earlier rules differ"]);
    await store.setAudience(building, moved.pageHash, moved.id, false, "everybody", moved.revision);
    const due = await desk();
    assert.deepEqual(changeAudience(due.reviews[0], due.rows).toTell, [due.rows[0]]);
    assert.match(due.rows[0].message, /Now:\nBanned on the roof:\nCharcoal grills/);
    await ana.send();
    const sent = await desk();
    assert.deepEqual(changeAudience(sent.reviews[0], sent.rows).leftOut[0].reasons, ["Already informed"]);
  } finally {
    await store.close();
  }
});

test("Tables, numbered steps and a qualification after a list keep their context", () => {
  const table = "\n\n| Item | Hours |\n| --- | --- |\n| Grill | 10 AM |";
  const [grill] = ruleChanges("Free:" + table, "Costs extra:" + table, null);
  assert.match(grill.after, /Costs extra:.*Grill/s);
  const steps = ruleChanges("1. Leave.\n2. Call.", "1. Call.\n2. Leave.", null);
  assert.equal(steps.length, 0);
  assert(unexplainedPlaces("1. Leave.\n2. Call.", "1. Call.\n2. Leave.").length, "check the order by hand");
  const list = "- No animals.\n- No smoking.\n\n";
  const [exception] = ruleChanges(list + "This applies to everyone.", list + "This excludes residents.", null);
  assert.equal(exception.after, "- No animals.\n- No smoking.\nThis excludes residents.");
});

test("A struck party ban appears as removed on both the guest page and the message", async () => {
  const building = "harbor-lofts",
    ban = "Parties and events are not allowed in any unit or on the roof terrace.";
  let current = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    await guest(store, "Ana");
    current = current.replace(ban, "~~" + ban + "~~");
    const edit = (await store.deskWithReviews(building)).reviews[0];
    assert(edit.pending);
    assert.equal(edit.unit.after, "");
    assert.equal(edit.before, ban);
    assert(!onPage(current)(ban));
    assert(!rulesAbout(current, ["parties"]).some((s) => s.includes(ban)));
    await store.setAudience(building, edit.pageHash, edit.id, false, "everybody", edit.revision);
    const [row] = await store.desk(building);
    const html = resultPage(
      row.arrival,
      row.attempt!,
      await store.quiz(row.attempt!.quizId),
      { rulesText: current },
      false,
      store.now(),
      {},
      await audienceDecisions(store.db, building),
    );
    for (const text of [html, row.message]) {
      assert.match(text, /One line no longer applies\. It used to say: .{1,8}Parties and events/);
      assert(!text.includes("~~"));
    }
  } finally {
    await store.close();
  }
});

test("A price without a saved audience still needs a decision", () => {
  const change = ruleChanges("## Fee\nEach bag costs $12.", "## Fee\nEach bag costs $15.", null);
  assert.equal(change.length, 1);
  assert.equal(change[0].pending, true);
  assert.equal(change[0].previousAudience, null);
});

test("A removed line keeps additions and rewordings from its own save through later edits", async () => {
  const building = "harbor-lofts";
  let current = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    const reviews = async () => (await store.deskWithReviews(building)).reviews;
    await reviews();
    const added = "Register animals at the front desk.";
    current = current
      .replace(/^- Pets are not allowed.*\n/m, "")
      .replace("free on Sundays.", `free on Sundays.\n- ${added}`)
      .replace("$18 per night", "$25 per night");
    const changes = await reviews();
    const gone = changes.find((c) => !c.unit.after)!;
    const addition = changes.find((c) => !c.unit.before)!;
    const companions = [
      added,
      "The building has 8 parking spots in the garage on level B1. A spot must be booked in advance and costs $25 per night; it is not included in the reservation.",
    ];
    assert.deepEqual(gone.addedInSameSave.toSorted(), companions.toSorted());
    assert.deepEqual(addition.addedInSameSave, []);
    await store.setAudience(building, addition.pageHash, addition.id, false, "pets", addition.revision);
    const removal = async () => (await reviews()).find((c) => c.id === gone.id)!;
    assert.deepEqual((await removal()).addedInSameSave.toSorted(), companions.toSorted());
    current += "\n- The roof closes at noon.\n";
    assert.deepEqual((await removal()).addedInSameSave.toSorted(), companions.toSorted());
  } finally {
    await store.close();
  }
});

async function guest(store: Store, guestName: string, parking = "no") {
  const building = "harbor-lofts";
  const arrival = await store.createArrival({
    buildingId: building,
    guestName,
    arrivalDate: addDays(dayInZone(getBuilding(building).timeZone, store.now()), 1),
  });
  let attempt = await store.start(arrival.token);
  attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, {
    parking,
    pets: "no",
    visitors: "no",
    "check-in": "no",
  });
  const quiz = await store.quiz(attempt.quizId);
  const answers = Object.fromEntries(
    quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }]),
  );
  attempt = await store.save(arrival.token, attempt.id, attempt.revision, answers);
  await store.submit(arrival.token, attempt.id, attempt.revision);

  const send = async () => {
    const row = (await store.desk(building)).find((r) => r.arrival.id === arrival.id)!;
    await store.mark(arrival.id, attempt.id, "sent", "", row.actions.revision, row.updates!.copy);
  };
  await send();
  return { arrival, send };
}

test("Undo of a wording choice leaves a separately approved gate notice for guests on foot", async () => {
  const building = "harbor-lofts";
  let current = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    const mia = await guest(store, "Mia");
    const desk = () => store.deskWithReviews(building);
    current = current.replace("must be booked in advance", "must be reserved in advance");
    const edit = (await desk()).reviews[0];
    await store.setAudience(building, edit.pageHash, edit.id, false, "unchanged", edit.revision);
    current = current.replace("in the reservation.", "in the reservation. The gate closes at midnight.");
    const gate = (await desk()).reviews.find((c) => c.pending && c.after.includes("midnight"))!;
    assert.equal(gate.unit.after, "the gate closes at midnight");
    await store.setAudience(building, gate.pageHash, gate.id, false, "everybody", gate.revision);
    const saved = (await desk()).reviews.find((c) => c.id === edit.id)!;
    assert(saved.suppressed);
    await store.setAudience(building, saved.pageHash, saved.decision!.id, true, "unchanged", saved.revision);
    const { rows, reviews } = await desk();
    assert(reviews.some((c) => c.pending && c.id === edit.id));
    const row = rows.find((r) => r.arrival.id === mia.arrival.id)!;
    assert(row.updates!.changes.some((c) => c.id === gate.id && isDue(c)));
    assert.match(row.message, /gate closes at midnight/);
    assert.doesNotMatch(row.message, /reserved in advance/);
  } finally {
    await store.close();
  }
});

test("A pedestrian stays excluded when the parking price returns to the page they started with", async () => {
  const building = "harbor-lofts",
    original = readRules(building);
  let current = original;
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    const mia = await guest(store, "Mia"),
      sam = await guest(store, "Sam", "yes");
    const check = async (price: string) => {
      const { rows, reviews } = await store.deskWithReviews(building);
      const change = reviews.find((change) => change.after.includes(price))!;
      assert.deepEqual(change.excludedFor[mia.arrival.id], ["parking"]);
      assert.deepEqual(change.excludedFor[sam.arrival.id], []);
      assert.deepEqual(change.arrivals.parking, [sam.arrival.id]);
      assert(rows.find((row) => row.arrival.id === sam.arrival.id)!.message.includes(price));
      const onFoot = rows.find((row) => row.arrival.id === mia.arrival.id)!;
      assert(!onFoot.message.includes(price));
      return onFoot.updates!.changes;
    };
    current = original.replace("$18 per night", "$25 per night");
    await check("$25 per night");
    await sam.send();
    current = original;
    assert.deepEqual(await check("$18 per night"), []);
  } finally {
    await store.close();
  }
});

test("Removal drafts wait only for questions still open for this guest", async () => {
  const building = "harbor-lofts";
  let page = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? page : readRules(id)));
  try {
    await store.init();
    const sent = await guest(store, "Ana"),
      unsent = await guest(store, "Bea");
    page = page
      .replace("$18 per night", "$25 per night")
      .replace("## Amenities\n", "## Amenities\n- Charge electric cars at the marked spot.\n");
    await reviewPending(store, building);
    await sent.send();
    page = page.replace("$25 per night", "$18 per night");
    await reviewPending(store, building);
    page = page.replace(/## Parking\n[^]*?(?=\n## )/, "");
    const desk = () => store.deskWithReviews(building);
    const answered = new Set<string>();
    for (;;) {
      const { rows, reviews } = await desk();
      const open = reviews.filter((c) => c.pending);
      for (const row of rows) {
        for (const change of row.updates!.changes.filter((c) => !c.unit.after)) {
          if (change.pending || change.blockedBy?.length) {
            assert(
              open.some((c) => c.id === change.id || change.blockedBy?.includes(c.id)),
              "a held removal has a question",
            );
          } else {
            assert(isDue(change) && row.message.includes(change.removed!), "every answered removal has a draft");
          }
        }
      }
      if (!open.length) break;
      const next = open[0];
      assert(!answered.has(next.id), "one answer settles each removal");
      answered.add(next.id);
      await store.setAudience(building, next.pageHash, next.id, false, "everybody", next.revision);
    }
    for (const row of (await desk()).rows) {
      assert.equal(row.message.match(/It used to say/g)?.length, 4);
    }
    await sent.send();
    await unsent.send();
    for (const row of (await desk()).rows) assert.equal(row.updates!.changes.length, 0);
  } finally {
    await store.close();
  }
});

test("Announcing a section's removal and return to everyone keeps later price updates with its readers", async () => {
  const building = "harbor-lofts",
    original = readRules(building);
  let page = original;
  const store = new Store("memory://", (id) => (id === building ? page : readRules(id)));
  try {
    await store.init();
    const walker = await guest(store, "Ana"),
      driver = await guest(store, "Sam", "yes");
    for (const version of [original.replace(/## Parking\n[^]*?(?=\n## )/, ""), original]) {
      page = version;
      await reviewPending(store, building);
      for (const row of await store.desk(building)) assert.match(row.message, /\$18 per night/);
      await walker.send();
      await driver.send();
    }
    page = original.replace("$18 per night", "$25 per night");
    const { rows, reviews } = await store.deskWithReviews(building);
    assert(!reviews.some((c) => c.pending));
    assert.doesNotMatch(rows.find((r) => r.arrival.id === walker.arrival.id)!.message, /\$25/);
    assert.match(rows.find((r) => r.arrival.id === driver.arrival.id)!.message, /\$25/);
  } finally {
    await store.close();
  }
});

test("An omitted gate code stays correctable through an unrelated save and another message", async () => {
  const building = "harbor-lofts";
  let current = readRules(building),
    now = new Date();
  const store = new Store(
    "memory://",
    (id) => (id === building ? current : readRules(id)),
    () => now,
  );
  try {
    await store.init();
    const { arrival, send } = await guest(store, "Ana");
    const desk = () => store.deskWithReviews(building);
    current += "\n## Entry\n- The gate code is 7712.\n";
    const first = (await desk()).reviews.find((c) => c.after.includes("7712"))!;
    await store.setAudience(building, first.pageHash, first.id, false, "parking", first.revision);
    assert(!(await desk()).rows[0].message.includes("7712"));
    current = current.replace("Check-out is at **11:00 AM**", "Check-out is at **10:00 AM**");
    assert.match((await desk()).rows[0].message, /10:00 AM/);
    await send();
    current = current.replace("Quiet hours are **10:00 PM", "Quiet hours are **9:00 PM");
    const latest = await desk();
    const gate = latest.reviews.filter((c) => c.after.includes("7712"));
    assert.equal(gate.length, 1, "the clerk can still find the gate code");
    const [card] = gate;
    assert.equal(card.currentAudience, "parking");
    assert.deepEqual(card.arrivals.parking, []);
    assert.deepEqual(card.arrivals.everybody, [arrival.id]);
    assert.equal(card.pageHash, latest.rows[0].updates!.pageHash);
    const correct = () => store.setAudience(building, card.pageHash, card.id, false, "everybody", card.revision);
    await correct();
    await assert.rejects(correct(), { code: "review_changed" });
    assert.match((await desk()).rows[0].message, /7712/);
    // Undo both choices after the newer save. Only Ana's copy exposes the unanswered edit.
    for (const choice of ["everybody", "parking"] as const) {
      const saved = (await desk()).reviews.find((c) => c.id === card.id)!;
      await store.setAudience(building, saved.pageHash, saved.decision!.id, true, choice, saved.revision);
    }
    const open = (await desk()).reviews.find((c) => c.id === card.id)!;
    assert(open.pending);
    await store.setAudience(building, open.pageHash, open.id, false, "everybody", open.revision);
    assert.match((await desk()).rows[0].message, /7712/);
    now = new Date(now.getTime() + (config.pastDays + 3) * 86400000);
    assert(!(await desk()).reviews.some((c) => c.after.includes("7712")));
  } finally {
    await store.close();
  }
});

test("When a bus departure moves into another sentence the removal shows that new wording", async () => {
  const building = "harbor-lofts";
  let current =
    "## Airport\n- The bus leaves at 7 AM.\n- Seats must be reserved.\n- The bus leaves at 9 AM. The fare is $10.\n";
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init({ loadCheckedQuizzes: async () => [] });
    const reviews = async () => (await store.deskWithReviews(building)).reviews;
    const guest = await store.createArrival({
      buildingId: building,
      guestName: "Lee",
      arrivalDate: addDays(dayInZone(getBuilding(building).timeZone, store.now()), 1),
    });
    const [invite] = await store.desk(building);
    await store.mark(guest.id, null, "sent", "", invite.actions.revision, invite.updates!.copy);
    const joined = "The bus leaves at 7 AM and 9 AM.";
    current = current.replace("The bus leaves at 7 AM.", joined).replace("The bus leaves at 9 AM. ", "");
    const removal = async () => (await reviews()).find((c) => !c.unit.after)!;
    assert.deepEqual((await removal()).addedInSameSave, [joined]);
    current += "\n- Pay on board.\n";
    const gone = await removal();
    assert.deepEqual(gone.addedInSameSave, [joined]);
    await store.setAudience(building, gone.pageHash, gone.id, false, "unchanged", gone.revision);
    current += "\n- Bring exact change.\n";
    const saved = await removal();
    assert.deepEqual(saved.addedInSameSave, [joined]);
    assert(saved.suppressed);
    assert(!(await store.desk(building))[0].message.includes("no longer applies"));
  } finally {
    await store.close();
  }
});

test("A price coming back and a new fee leave no guest held without an actionable question", async () => {
  const building = "harbor-lofts";
  let current = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    await guest(store, "Mia");
    await guest(store, "Sam", "yes");
    await guest(store, "Dana", "more");
    const desk = async () => {
      const result = await store.deskWithReviews(building);
      for (const row of result.rows.filter((r) => r.messageState === "held")) {
        const pending = row.updates!.changes.filter((c) => c.pending);
        assert(pending.length);
        for (const c of pending)
          assert(
            result.reviews.some((r) => r.pending && r.id === c.id && r.arrivals.everybody.includes(row.arrival.id)),
            "a held guest needs a question for this edit",
          );
      }
      return result;
    };
    current = current.replace("$18 per night", "$25 per night");
    await desk();
    const fee = "A second car costs $30 per night and needs a permit.";
    current = current
      .replace("$25 per night", "$18 per night")
      .replace("## Parking\n", "## Parking\n- " + fee + "\n")
      .replace(/^- Pets are not allowed.*\n/m, "");
    for (const [words, choice] of [
      ["second car", "second-car"],
      ["Pets are not allowed", "pets"],
    ] as const) {
      const review = (await desk()).reviews.find((c) => c.pending && (c.before + c.after).includes(words))!;
      assert(review);
      await store.setAudience(building, review.pageHash, review.id, false, choice, review.revision);
    }
    const final = await desk();
    assert(!final.reviews.some((c) => c.pending));
    for (const row of final.rows) {
      assert.notEqual(row.messageState, "held");
      assert.equal(row.message.includes(fee), row.arrival.guestName === "Dana", row.arrival.guestName);
      assert.doesNotMatch(row.message, /\$25|\$18/);
    }
    current = current.replace("## Parking\n", "## Parking\n- The front door is closed this week.\n");
    const entry = (await desk()).reviews.find((c) => c.after.includes("front door"))!;
    await store.setAudience(building, entry.pageHash, entry.id, false, "everybody", entry.revision);
    const mia = (await desk()).rows.find((r) => r.arrival.guestName === "Mia")!;
    assert.match(mia.message, /House rules\n[^\n]*front door/);
    assert.doesNotMatch(mia.message, /Parking\n[^\n]*front door/);
  } finally {
    await store.close();
  }
});

for (const shape of ["price above the list", "renamed heading"]) {
  test(`Parking keeps its own readers through a ${shape} and a price reversal`, async () => {
    const building = "harbor-lofts";
    let current = readRules(building);
    const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
    try {
      await store.init();
      const sam = await guest(store, "Sam", "yes"),
        dana = await guest(store, "Dana", "yes"),
        mia = await guest(store, "Mia");
      const desk = () => store.deskWithReviews(building);
      const rename = shape === "renamed heading";
      current = rename
        ? current.replace("## Parking", "## Cars and parking")
        : current.replace(
            /## Parking\n- The building has[^\n]*\n/,
            "## Parking\nA garage spot costs **$18 per night**.\n\n",
          );
      const waiting = (await desk()).reviews.filter((c) => c.pending);
      if (rename) assert.equal(waiting.length, 1);
      for (const edit of waiting)
        await store.setAudience(
          building,
          edit.pageHash,
          edit.id,
          false,
          rename ? "everybody" : "parking",
          edit.revision,
        );
      for (const person of [sam, dana, mia]) await person.send();
      const check = async (expected: string[], price: string) => {
        const { rows, reviews } = await desk();
        assert.deepEqual(
          reviews.filter((c) => c.pending).map((c) => c.after),
          [],
        );
        const due = rows.filter((r) => r.updates!.changes.some(isDue));
        assert.deepEqual(due.map((r) => r.arrival.id).sort(), expected.sort());
        for (const row of due) assert(row.message.includes(price));
      };
      current = current.replace("$18", "$25");
      await check([sam.arrival.id, dana.arrival.id], "$25");
      await sam.send();
      current = current.replace("$25", "$18");
      await check([sam.arrival.id], "$18");
    } finally {
      await store.close();
    }
  });
}

test("A changed introduction has one question for intact items, separate from new or revised items", () => {
  const old = "Do not leave these outside. This includes:\n\n- Candles\n- Grills\n- Small bins";
  const now = old.replace("outside", "on the balcony").replace("Small", "Large") + "\n- Wet towels";
  const changes = ruleChanges(old, now, null);
  assert.equal(changes.length, 3);
  const together = changes.find((c) => c.after.includes("Candles"))!;
  assert.match(together.after, /Do not leave these on the balcony\. This includes:.*Candles.*Grills/s);
  assert.equal(together.after.match(/This includes/g)?.length, 1);
  assert.match(together.after, /Large bins.*Wet towels/s);
  assert(!isDue(together), "the whole piece waits for the new and revised items");
  assert(changes.some((c) => c.before.includes("Small bins") && c.after.includes("Large bins")));
  assert(changes.some((c) => !c.before && c.after.includes("Wet towels")));
});

test("A price in a list introduction follows the existing readers without a new question", () => {
  const base = "## Extras\n",
    old = base + "For $18:\n- One towel\n- One locker",
    now = old.replace("$18", "$25");
  const approvals = ruleChanges(base, old, null).map((c) => ({
    ...c.unit,
    id: c.id,
    edit: c.id,
    readers: "parking" as const,
    audience: "parking" as const,
  }));
  const updates = ruleChanges(old, now, null, approvals);
  assert.equal(updates.length, 1);
  assert(isDue(updates[0]));
  assert.deepEqual(updates[0].topics, ["parking"]);
  assert.match(updates[0].after, /For \$25:.*towel.*locker/s);
});

test("A fragment takes the last sentence, and a complete item stands alone", () => {
  const old = "## Roof\nBring a hat. The following are not allowed.\n\n- Grills\n";
  const added = ruleChanges(old, old + "- Candles\n- Small tables are welcome.\n", null);
  assert.deepEqual(
    added.map((c) => c.after),
    ["The following are not allowed.\n- Candles", "Small tables are welcome."],
  );
  const moved = ruleChanges(old, old.replace("not allowed", "allowed"), null);
  assert.equal(moved.length, 1);
  assert.match(moved[0].after, /are allowed\..*Grills/s);
});

test("Changed column titles apply once to the rows that kept their values", () => {
  const old = "## Roof\n| Name | Fee |\n|---|---|\n| Chairs | $2 |\n| Tables | $4 |";
  const edits = ruleChanges(old, old.replace("Fee", "Deposit"), null);
  assert.equal(edits.length, 1);
  assert.match(edits[0].after, /Chairs.*Deposit.*Tables.*Deposit/s);
});

test("Hanging a list or a table below a standing sentence never lifts it", () => {
  const ban = "Pets are not allowed.";
  for (const detail of [
    "  - Only registered service animals are exempt.",
    "\n  | Animal | Fee |\n  |---|---|\n  | Dog | $20 |",
  ]) {
    const old = "## Pets\n- " + ban + "\n- Use the service door.";
    const now = old.replace(ban, ban + "\n" + detail);
    const changes = ruleChanges(old, now, null);
    assert.equal(changes.length, 1);
    assert(changes[0].unit.after);
    assert.match(changes[0].after, /Pets are not allowed/);
    const [gone] = ruleChanges(now, old, null);
    assert(gone && !gone.unit.after);
    assert(!gone.before.slice(gone.after.length).includes(ban));
  }
  const checkout = readRules("pine-court"),
    remains = "Leave both keys on the kitchen counter and pull the door closed.";
  const table = checkout.replace(
    " A missing key costs **$60** and forces a lock change.",
    "\n\n| Item | Fee |\n|---|---|\n| Missing key | $60 |",
  );
  const edits = ruleChanges(checkout, table, null);
  assert(edits.some((c) => c.after.includes("$60")));
  assert(!edits.some((c) => !c.unit.after && c.before.slice(c.after.length).includes(remains)));
});

test("Readers follow the price or time in an introduction in both directions", () => {
  for (const [first, next] of [
    ["$18", "$25"],
    ["5 PM", "6 PM"],
  ])
    for (const end of [":", "."]) {
      const empty = "## Extras\n";
      const old = empty + "Available at " + first + end + "\n\n- Locker\n- Towels";
      const higher = old.replace(first, next);
      const choices = ruleChanges(empty, old, null).map((c) => ({
        ...c.unit,
        id: c.id,
        edit: c.id,
        readers: "parking" as const,
        audience: "parking" as const,
      }));
      for (const [before, after, value] of [
        [old, higher, next],
        [higher, old, first],
      ]) {
        const updates = ruleChanges(before, after, null, choices);
        assert.equal(updates.length, 1);
        assert(isDue(updates[0]), value + end);
        assert.deepEqual(updates[0].topics, ["parking"]);
        assert(updates[0].after.includes(value));
      }
    }
});

test("Removing a nested detail leaves both the parent rule and its own label in force", () => {
  const old = "## Pets\nIn the garden:\n- Keep pets on a leash.\n  - Carry a spare leash.\n  - Use the side gate.";
  const now = old.replace("  - Carry a spare leash.\n", "");
  const changes = ruleChanges(old, now, null);
  assert.equal(changes.length, 1);
  const [removed] = changes;
  assert.equal(removed.after, "In the garden:\n- Keep pets on a leash.");
  assert.equal(removed.removed, "Carry a spare leash.");
});

test("A price in the parent and its child can change together and return without a question", () => {
  const old = "- Parking costs $18.\n  - A second car costs $18.";
  const now = old.replaceAll("$18", "$25");
  const choices = ruleChanges("", old, null).map((line) => ({
    ...line.unit,
    id: line.id,
    edit: line.id,
    readers: "parking" as const,
    audience: "parking" as const,
  }));
  for (const [from, to, price] of [
    [old, now, "$25"],
    [now, old, "$18"],
  ]) {
    const changes = ruleChanges(from, to, null, choices);
    assert.equal(changes.length, 2);
    for (const line of changes) {
      assert(isDue(line));
      assert.deepEqual(line.topics, ["parking"]);
      assert(line.after.includes(price));
    }
  }
});

test("A guest on foot who never received a new list cannot reopen its price decision", async () => {
  const building = "harbor-lofts";
  let current = readRules(building);
  const store = new Store("memory://", (id) => (id === building ? current : readRules(id)));
  try {
    await store.init();
    const sam = await guest(store, "Sam", "yes"),
      mia = await guest(store, "Mia");
    const desk = () => store.deskWithReviews(building);
    current += "\n## Extra parking\nA garage space costs $18 per night:\n\n- Level B1\n- Booked ahead\n";
    for (const card of (await desk()).reviews.filter((c) => c.pending))
      await store.setAudience(building, card.pageHash, card.id, false, "parking", card.revision);
    await sam.send();
    for (const price of ["$25", "$18", "$25"]) {
      current = current.replace(/costs \$\d+ per night:/, "costs " + price + " per night:");
      const { reviews, rows } = await desk();
      assert.deepEqual(
        reviews.filter((c) => c.pending).map((c) => c.after),
        [],
      );
      assert(rows.find((r) => r.arrival.id === sam.arrival.id)!.message.includes(price));
      assert.equal(rows.find((r) => r.arrival.id === mia.arrival.id)!.message, "");
      await sam.send();
    }
  } finally {
    await store.close();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { config } from "../src/config.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { topicsOf } from "../src/stay.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { ruleChanges, ruleKey } from "../src/rule-changes.ts";
import { pendingUpdates, changeAudience } from "../src/updates-view.ts";
import { deskPage } from "../src/desk-view.ts";
import { resultPage } from "../src/guest-views.ts";
import { audienceDecisions, rememberPage } from "../src/store-updates.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import { handler } from "../src/http.ts";
import { guestMessage } from "../src/message.ts";
import { chooseReview, reviewPending } from "./desk-fixture.ts";
import { h } from "../src/view-common.ts";

const originals = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));
async function world(wrong: string[] = [], car = true) {
  let page = originals["harbor-lofts"],
    tick = 0;
  const zero = Date.now(),
    now = () => new Date(zero + tick++);
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]), now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  const arrival = await store.createArrival({
    buildingId: "harbor-lofts",
    guestName: "Sam",
    arrivalDate: addDays(dayInZone("America/Bogota", now()), 1),
  });
  let attempt = await store.start(arrival.token);
  attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, {
    parking: car ? "yes" : "no",
    pets: "no",
    visitors: "no",
    "check-in": "no",
  });
  const quiz = await store.quiz(attempt.quizId);
  attempt = await store.save(
    arrival.token,
    attempt.id,
    attempt.revision,
    Object.fromEntries(
      quiz.questions.map((q) => [
        q.id,
        {
          optionIds: topicsOf(q, config.topics).some((id) => wrong.includes(id))
            ? [q.options.find((o) => !q.correctOptionIds.includes(o.id))!.id]
            : q.correctOptionIds,
          unsure: false,
        },
      ]),
    ),
  );
  await store.submit(arrival.token, attempt.id, attempt.revision);
  const row = async () => (await store.desk("harbor-lofts")).find((row) => row.arrival.id === arrival.id)!;
  const mark = async (action: string) => {
    const current = await row();
    await store.mark(arrival.id, attempt.id, action, "", current.actions.revision, current.updates!.copy);
  };
  return {
    store,
    arrival,
    quiz,
    row,
    mark,
    now,
    review: (choice: "everybody" | "parking" = "everybody") => reviewPending(store, "harbor-lofts", choice),
    html: async () => {
      const desk = await store.deskWithReviews("harbor-lofts");
      return deskPage("harbor-lofts", desk.rows, "", now(), { guest: "", did: "" }, desk.reviews);
    },
    set: (text: string) => {
      page = text;
    },
    page: () => page,
  };
}
const ownLine = (html: string) => html.slice(html.indexOf('<section class="day"'));

test("A wording fix keeps the guest's first correction alongside a later update", async () => {
  const w = await world(["parking"]);
  try {
    w.set(w.page().replace("and costs **$18 per night**", "and is **$18 per night**"));
    const first = await w.row();
    assert.equal(first.messageState, "held");
    assert.equal(first.message, "");
    const change = first.updates!.changes.find((c) => c.pending)!;
    await chooseReview(
      w.store,
      w.arrival.buildingId,
      first.updates!.pageHash,
      change.id,
      false,
      "unchanged",
      change.revision,
    );
    assert.match((await w.row()).message, /and is \$18 per night/);
    w.set(w.page().replace("Quiet hours are **10:00 PM", "Quiet hours are **9:00 PM"));
    const both = await w.row();
    assert.match(both.message, /and is \$18 per night/);
    assert.match(both.message, /9:00 PM/);
    await w.mark("sent");
    assert.equal((await w.row()).messageState, "none");
  } finally {
    await w.store.close();
  }
});

test("A ready update cannot replace a held first correction", async () => {
  const w = await world(["parking"]);
  try {
    w.set(
      w
        .page()
        .replace("and costs **$18 per night**", "and is **$18 per night**")
        .replace("Quiet hours are **10:00 PM", "Quiet hours are **9:00 PM"),
    );
    const row = await w.row();
    assert.equal(row.messageState, "held");
    assert.equal(row.message, "");
  } finally {
    await w.store.close();
  }
});

test("Reading a pending rule on the guest page does not count as a message", async () => {
  const w = await world([], false);
  try {
    await w.mark("sent");
    const closure = "The front door is closed this week.";
    w.set(
      w
        .page()
        .replace("free on Sundays.", "free on Sundays.\n- " + closure)
        .replace(/^- Pets are not allowed.*\n/m, ""),
    );
    const row = await w.row();
    const page = resultPage(
      w.arrival,
      row.attempt!,
      w.quiz,
      { rulesText: w.page() },
      false,
      w.now(),
      {},
      await audienceDecisions(w.store.db, w.arrival.buildingId),
    );
    assert(page.includes(closure));
    assert(!page.includes("no longer applies"));
    assert.equal((await w.row()).message, "");
    const change = row.updates!.changes.find((c) => c.after.includes(closure))!;
    await chooseReview(
      w.store,
      w.arrival.buildingId,
      row.updates!.pageHash,
      change.id,
      false,
      "everybody",
      change.revision,
    );
    assert((await w.row()).message.includes(closure));
  } finally {
    await w.store.close();
  }
});

test("careful additions have no Before on the guest page, and an old quiz is explained before its answers", async () => {
  const w = await world();
  try {
    const row = await w.row(),
      before = "## Amenities\n- The gym is on the ground floor.\n- The roof is open all day. Closed on Mondays.\n",
      after = before.replace("The gym is on the ground floor.", "The gym is on the ground floor. Closed on Mondays."),
      quiz = { ...w.quiz, rulesText: before };
    const html = resultPage(w.arrival, row.attempt!, quiz, { rulesText: after }, false, w.now());
    const news = html.slice(html.indexOf('id="house-rule-updates"'), html.indexOf('class="all"'));
    assert(news.includes("The gym is on the ground floor. Closed on Mondays."));
    assert(!news.includes("What it said before") && !news.includes("<summary>Earlier wording</summary>"), news);
    const notice = "We checked your answers against the house rules as they were when you started the quiz.";
    assert(html.includes(notice));
    assert(
      html.indexOf(notice) > html.indexOf('id="house-rule-updates"') &&
        html.indexOf(notice) < html.indexOf('class="all"'),
    );
    assert(!resultPage(w.arrival, row.attempt!, quiz, { rulesText: before }).includes(notice));
    assert(
      deskPage("harbor-lofts", [], "", w.now()).includes(
        `Guests who arrived more than ${config.pastDays} days ago aren&#39;t on this page.`,
      ),
    );
  } finally {
    await w.store.close();
  }
});

test("near and later link guests keep the headline count, and heading markup stays text", async () => {
  const w = await world();
  try {
    const near = await w.store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Near link",
        arrivalDate: dayInZone("America/Bogota", w.now()),
      }),
      later = await w.store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Later link",
        arrivalDate: addDays(dayInZone("America/Bogota", w.now()), 12),
      });
    for (const arrival of [near, later]) {
      const row = (await w.store.desk("harbor-lofts")).find((row) => row.arrival.id === arrival.id)!;
      await w.store.mark(arrival.id, null, "sent", "", row.actions.revision, row.updates!.copy);
    }
    w.set(
      w.page().replace("4:00 PM", "5:00 PM") + "\n## <strong>Front desk</strong>\n- Ask for a towel at the desk.\n",
    );
    await w.review();
    const html = await w.html();
    assert(html.includes("3 guests need a message"));
    assert(html.indexOf("Near link</h3>") < html.indexOf("Later link</h3>"));
    assert(html.includes("&lt;strong&gt;Front desk&lt;/strong&gt;") && !html.includes("<strong>Front desk</strong>"));
  } finally {
    await w.store.close();
  }
});

test("same-time send and arrangement Undo follows the journal order", async () => {
  const w = await world();
  try {
    const frozen = w.now();
    w.store.now = () => frozen;
    await w.mark("arranged");
    await w.mark("sent");
    await w.mark("undo");
    let row = await w.row();
    assert(row.actions.settledAt && !row.actions.messageSentAt);
    await w.mark("undo");
    row = await w.row();
    assert(!row.actions.settledAt && !row.actions.messageSentAt);
    await w.mark("sent");
    await w.mark("arranged");
    await w.mark("undo");
    row = await w.row();
    assert(row.actions.messageSentAt && !row.actions.settledAt);
  } finally {
    await w.store.close();
  }
});

test("a whole careful removal labels its folded earlier text once on the guest page", async () => {
  const w = await world();
  try {
    const oldParagraph = w
      .page()
      .split("\n")
      .find((line) => line.includes("Your door code arrives"))!;
    assert(oldParagraph);
    w.set(
      w.page().replace(oldParagraph, "") + "\n## Deposits and damages\n- A key card stops working at check-out time.\n",
    );
    await w.review();
    const row = await w.row();
    const removed = pendingUpdates(row).find((change) => change.wordingOnly && !change.unit.after && !change.after)!;
    assert(removed, JSON.stringify(row.updates!.changes));
    const html = resultPage(
      w.arrival,
      row.attempt!,
      w.quiz,
      { rulesText: w.page() },
      false,
      w.now(),
      {},
      await audienceDecisions(w.store.db, "harbor-lofts"),
    );
    const updates = html.slice(html.indexOf('id="house-rule-updates"'));
    const article = updates.match(/<article>[^]*?<\/article>/g)?.find((text) => text.includes(removed.before));
    assert(article, updates);
    assert(article.includes("One line no longer applies. It used to say:"), article);
    assert(!article.includes("Before:"), article);
  } finally {
    await w.store.close();
  }
});

test("the guest page names the removed words before the surviving current wording", async () => {
  const w = await world();
  try {
    const removed = "It stops working at check-out time.";
    assert(w.page().includes(removed));
    w.set(w.page().replace(removed, "") + "\n## Deposits and damages\n- A key card stops working at check-out time.\n");
    await w.review();
    const row = await w.row();
    const partial = pendingUpdates(row).find((change) => change.wordingOnly && !change.unit.after && change.after);
    assert(partial, JSON.stringify(row.updates!.changes));
    const html = resultPage(
      w.arrival,
      row.attempt!,
      w.quiz,
      { rulesText: w.page() },
      false,
      w.now(),
      {},
      await audienceDecisions(w.store.db, "harbor-lofts"),
    );
    const updates = html.slice(html.indexOf('id="house-rule-updates"'));
    const article = updates.match(/<article>[^]*?<\/article>/g)?.find((text) => text.includes(partial.after));
    assert(article, updates);
    assert(article.includes("Now:<br>" + h(partial.after).replaceAll("\n", "<br>")), article);
    assert(article.indexOf("It used to say:") < article.indexOf(partial.after), article);
    assert(article.includes("It stops working at check-out time."), article);
  } finally {
    await w.store.close();
  }
});

test("a joined departure's historical sentence gets careful words in both the desk and its ready message", async () => {
  const w = await world();
  try {
    const old =
      "\n## Airport\n- The bus leaves at 7 AM.\n- Seats must be reserved.\n- The bus leaves at 9 AM. The fare is $10.\n";
    const today = "\n## Airport\n- The bus leaves at 7 AM and 9 AM.\n- Seats must be reserved.\n- The fare is $10.\n";
    w.set(w.page() + old);
    await w.review();
    await w.mark("sent");
    w.set(w.page().replace(old, today));
    const waiting = (await w.store.deskWithReviews("harbor-lofts")).reviews.filter((c) => c.pending);
    for (const change of waiting)
      await chooseReview(
        w.store,
        "harbor-lofts",
        change.pageHash,
        change.id,
        false,
        change.unit.after ? "everybody" : "unchanged",
      );
    const row = await w.row();
    const changes = pendingUpdates(row);
    assert(!changes.some((change) => !change.unit.after));
    assert(row.message.includes("7 AM and 9 AM"), row.message);
    assert(!row.message.includes("This line was removed here"), row.message);
    const html = deskPage("harbor-lofts", [row], "", w.now());
    assert(html.includes("7 AM and 9 AM"), html);
    assert(!html.includes("No longer listed"), html);
  } finally {
    await w.store.close();
  }
});

test("a dismissed price stays separate from a new gate, whose Everybody press survives regrouping and Undo", async () => {
  const w = await world([], false);
  try {
    w.set(w.page().replace("$18 per night", "$25 per night"));
    let row = await w.row();
    const price = row.updates!.changes.find((change) => change.after.includes("$25 per night"))!;
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, price.id);
    row = await w.row();
    const pricePress = row.updates!.changes.find((change) => change.after.includes("$25 per night"))!.decision!;
    w.set(
      w
        .page()
        .replace(
          "it is not included in the reservation.",
          "it is not included in the reservation. The garage gate closes at midnight.",
        ),
    );
    row = await w.row();
    const gate = row.updates!.changes.find((change) => change.after === "The garage gate closes at midnight.");
    assert(gate, JSON.stringify(row.updates!.changes));
    assert.equal(gate.unit.before, "");
    assert(row.updates!.changes.find((change) => change.id === price.id)?.suppressed);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, gate.id, false, "everybody");
    row = await w.row();
    const gatePress = pendingUpdates(row).find((change) => change.after.includes("gate closes"))!.decision!;
    assert.equal(gatePress.audience, "everybody");
    assert(!row.message.includes("$25") && !row.message.includes("$18"), row.message);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, pricePress.id, true, "nobody");
    row = await w.row();
    const together = pendingUpdates(row).find((change) => change.after.includes("gate closes"))!;
    assert.equal(together?.after, "The garage gate closes at midnight.");
    assert(row.message.includes("gate closes") && !row.message.includes("$25"), row.message);
    assert.equal(together.decision?.id, gatePress.id);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, gatePress.id, true, "everybody");
    assert.equal(pendingUpdates(await w.row()).length, 0);
  } finally {
    await w.store.close();
  }
});

test("audience reasons compare this rule with the saved copy, not the whole current page", async () => {
  const w = await world();
  try {
    const initial = w.page();
    w.set(initial.replace("4:00 PM", "5:00 PM"));
    const checkIn = pendingUpdates(await w.row()).find((change) => change.after.includes("5:00 PM"))!;
    await w.mark("sent");
    w.set(w.page().replace("$18 per night", "$25 per night"));
    let row = await w.row();
    assert.deepEqual(changeAudience(checkIn, [row]).leftOut[0].reasons, ["Already informed"]);
    const different = {
      ...row,
      updates: { ...row.updates!, changes: [{ ...checkIn, id: "different", before: "Check-in opens at 3:00 PM." }] },
    };
    assert.equal(changeAudience(checkIn, [different]).toTell.length, 1);
    const line = w
      .page()
      .split("\n")
      .find((line) => line.includes("Vehicles taller than"))!;
    w.set(w.page().replace(line, ""));
    await w.review();
    const removed = pendingUpdates(await w.row()).find(
      (change) => !change.after && change.before.includes("Vehicles taller"),
    )!;
    assert(removed);
    await w.mark("sent");
    w.set(w.page() + "\n## Office\nThe front desk closes at 9 PM.\n");
    row = await w.row();
    assert.deepEqual(changeAudience(removed, [row]).leftOut[0].reasons, ["Not in their copy"]);
  } finally {
    await w.store.close();
  }
});

test("everybody keeps all reached price versions, supersedes nobody, and Undo restores that choice", async () => {
  const w = await world([], false);
  try {
    const original = w.page();
    const ben = await w.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Ben",
      arrivalDate: addDays(dayInZone("America/Bogota", w.now()), 1),
    });
    let attempt = await w.store.start(ben.token);
    attempt = await w.store.saveStay(ben.token, attempt.id, attempt.revision, {
      parking: "yes",
      pets: "no",
      visitors: "no",
      "check-in": "no",
    });
    const quiz = await w.store.quiz(attempt.quizId);
    attempt = await w.store.save(
      ben.token,
      attempt.id,
      attempt.revision,
      Object.fromEntries(quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }])),
    );
    await w.store.submit(ben.token, attempt.id, attempt.revision);
    const driver = async () => (await w.store.desk("harbor-lofts")).find((row) => row.arrival.id === ben.id)!;
    w.set(original.replace("$18 per night", "$25 per night"));
    let row = await driver();
    await w.store.mark(ben.id, attempt.id, "sent", "", row.actions.revision, row.updates!.copy);
    // The clerk dismisses the $18 to $30 edit. Ben still has the $25 message.
    w.set(original);
    await w.row();
    w.set(original.replace("$18 per night", "$30 per night"));
    row = await w.row();
    const skipped = row.updates!.changes.find((change) => change.after.includes("$30"))!;
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, skipped.id);
    row = await driver();
    const shown = row.updates!.changes.find((change) => change.after.includes("$30"))!;
    assert(shown.before.includes("$25") && skipped.before.includes("$18"));
    assert(pendingUpdates(row).includes(shown));
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, skipped.id, false, "everybody");
    assert(pendingUpdates(await w.row()).some((change) => change.after.includes("$30")));
    w.set(original.replace("$18 per night", "$35 per night"));
    row = await w.row();
    const reached = pendingUpdates(row).find((change) => change.after.includes("$35"))!;
    assert(reached?.decision);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, reached.decision.id, true, "everybody");
    assert(!pendingUpdates(await w.row()).length);
    // The clerk dismisses the $18 to $30 edit. Ben still has the $25 message.
    w.set(original);
    await w.row();
    w.set(original.replace("$18 per night", "$30 per night"));
    assert((await w.row()).updates!.changes.find((change) => change.id === skipped.id)!.suppressed);
    row = await driver();
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, skipped.id, false, "everybody");
    row = await w.row();
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, skipped.id);
    assert(!pendingUpdates(await w.row()).length);
    assert(pendingUpdates(await driver()).some((change) => change.after.includes("$30")));
    row = await driver();
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, skipped.id, false, "everybody");
    row = await w.row();
    assert(pendingUpdates(row).some((change) => change.after.includes("$30")));
    await chooseReview(
      w.store,
      "harbor-lofts",
      row.updates!.pageHash,
      row.updates!.changes.find((change) => change.id === skipped.id)!.decision!.id,
      true,
      "everybody",
    );
    row = await w.row();
    assert(row.updates!.changes.find((change) => change.id === skipped.id)!.suppressed);
    row = await w.row();
    await chooseReview(
      w.store,
      "harbor-lofts",
      row.updates!.pageHash,
      row.updates!.changes.find((change) => change.id === skipped.id)!.decision!.id,
      true,
    );
    assert(pendingUpdates(await w.row()).some((change) => change.after.includes("$30")));
    w.set(original);
    assert(!pendingUpdates(await w.row()).length);
    assert(
      pendingUpdates(await driver()).some((change) => change.before.includes("$25") && change.after.includes("$18")),
    );
  } finally {
    await w.store.close();
  }
});

test("the desk compares against the last page it saw after a price goes back", async () => {
  const w = await world();
  try {
    const original = w.page();
    await w.row();
    w.set(original.replace("$18 per night", "$25 per night"));
    await w.row();
    w.set(original);
    await w.row();
    w.set(original.replace("$18 per night", "$30 per night"));
    const comparison = (await w.row()).updates!.observed!.find((change) => change.after.includes("$30"))!;
    assert(comparison.before.includes("$18") && !comparison.before.includes("$25"));
  } finally {
    await w.store.close();
  }
});

test("everybody on a new two-sentence bullet follows the next edit to either sentence", async () => {
  const w = await world([], false);
  try {
    const added = w.page() + "\n## This week\n- The garage gate is slow. Use the side door to the garage.\n";
    w.set(added);
    let row = await w.row();
    const change = row.updates!.changes.find((change) => change.after.includes("Use the side door"))!;
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, change.id, false, "everybody");
    assert.equal(pendingUpdates(await w.row()).length, 1);
    await w.mark("sent");
    w.set(added.replace("side door", "front door"));
    await w.review();
    row = await w.row();
    assert(pendingUpdates(row).some((change) => change.after.includes("front door")));
    assert(row.message.includes("front door"));
  } finally {
    await w.store.close();
  }
});

test("an arrangement is checked against its own page, never the guest's delivered page", async () => {
  const w = await world();
  try {
    await w.mark("sent");
    await w.mark("arranged");
    w.set(w.page().replace("2.0 m", "1.9 m"));
    await w.review("parking");
    let row = await w.row();
    assert(row.updates!.arrangementNeedsCheck);
    assert(row.message.includes("Does this still work for you? Just reply here."));
    assert(ownLine(deskPage("harbor-lofts", [row], "", w.now())).includes("Check if it still fits the new rule."));
    await w.mark("sent");
    row = await w.row();
    assert.equal(pendingUpdates(row).length, 0);
    assert(row.updates!.arrangementNeedsCheck);
    w.set(w.page().replace("4:00 PM", "5:00 PM"));
    row = await w.row();
    assert(!row.message.includes("Does this still work for you?"));
    await w.mark("arranged");
    row = await w.row();
    assert(!row.updates!.arrangementNeedsCheck);
    assert(pendingUpdates(row).some((change) => change.after.includes("5:00 PM")));
    await w.mark("undo");
    assert((await w.row()).updates!.arrangementNeedsCheck);
    assert(pendingUpdates(await w.row()).some((change) => change.after.includes("5:00 PM")));
  } finally {
    await w.store.close();
  }
});

test("fee and clearance choices stay separate, and reverting both clears the reminder but keeps both corrections", async () => {
  const w = await world();
  try {
    await w.mark("sent");
    await w.mark("arranged");
    const original = w.page();
    const otherEdits = original
      .replace("4:00 PM", "5:00 PM")
      .replace("11:00 AM", "10:00 AM")
      .replace("$300", "$350")
      .replace("7 days", "8 days");
    w.set(otherEdits.replace("$18 per night", "$25 per night").replace("2.0 m", "1.9 m"));
    let row = await w.row();
    const fee = row.updates!.changes.find((change) => change.after.includes("$25 per night"))!;
    const height = row.updates!.changes.find((change) => change.after.includes("1.9 m"))!;
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, fee.id, false, "everybody");
    row = await w.row();
    assert(row.updates!.changes.find((change) => change.id === fee.id)!.decision);
    assert(!row.updates!.changes.find((change) => change.id === height.id)!.decision);
    await chooseReview(
      w.store,
      "harbor-lofts",
      row.updates!.pageHash,
      row.updates!.changes.find((change) => change.id === fee.id)!.decision!.id,
      true,
      "everybody",
    );
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, height.id);
    row = await w.row();
    assert(pendingUpdates(row).some((change) => change.id === fee.id));
    assert(!pendingUpdates(row).some((change) => change.id === height.id));
    await chooseReview(
      w.store,
      "harbor-lofts",
      row.updates!.pageHash,
      row.updates!.changes.find((change) => change.id === height.id)!.decision!.id,
      true,
    );
    // The clearance and deposit wording need an explicit clerk choice before sending.
    await w.review();
    await w.mark("sent");
    assert((await w.row()).updates!.arrangementNeedsCheck);
    w.set(otherEdits);
    await w.review("parking");
    row = await w.row();
    assert(!row.updates!.arrangementNeedsCheck);
    assert.equal(pendingUpdates(row).length, 2);
    assert(row.message.includes("$25") && row.message.includes("$18"), row.message);
    assert(row.message.includes("1.9 m") && row.message.includes("2.0 m"), row.message);
  } finally {
    await w.store.close();
  }
});

test("a new help request cancels the arrangement without hiding Undo of the earlier send", async () => {
  const w = await world();
  try {
    await w.mark("sent");
    await w.mark("arranged");
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", "help");
    assert(ownLine(deskPage("harbor-lofts", [await w.row()], "", w.now())).includes("Undo send"));
    await w.mark("undo");
    assert.equal((await w.row()).actions.messageSentAt, null);
    await w.mark("sent");
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", "works");
    await w.mark("undo");
    assert(!ownLine(deskPage("harbor-lofts", [await w.row()], "", w.now())).includes("<mark>New</mark>"));
  } finally {
    await w.store.close();
  }
});

test("an excluded edit stays visible and Tell everybody covers the original and delivered replacement", async () => {
  const w = await world([], false);
  try {
    await w.mark("sent");
    w.set(w.page() + "\n## Parking\nThe garage closes on Friday.\n");
    await w.review("parking");
    const excluded = await w.row(),
      change = excluded.updates!.changes.find((change) => change.after.includes("garage closes"))!;
    assert(change && change.excluded?.includes("parking"));
    assert(!pendingUpdates(excluded).some((change) => change.after.includes("garage closes")));
    const panel = await w.html();
    assert(panel.includes("Nobody to tell") && panel.includes("No car") && panel.includes("Sam"));
    await chooseReview(w.store, "harbor-lofts", excluded.updates!.pageHash, change.id, false, "everybody");
    assert(
      pendingUpdates(await w.row()).some((change) => change.after.includes("Friday") && !change.conditional.length),
    );
    await w.mark("sent");
    w.set(w.page().replace("garage closes on Friday", "garage closes on Sunday"));
    await w.review();
    const correction = await w.row();
    assert(
      pendingUpdates(correction).some((change) => change.before.includes("Friday") && change.after.includes("Sunday")),
    );
    const current = (await w.store.deskWithReviews("harbor-lofts")).reviews.find((c) => c.after.includes("Sunday"))!;
    assert(current.decision && current.id !== change.id);
    await assert.rejects(
      w.store.setAudience("harbor-lofts", current.pageHash, change.id, true, "everybody", change.revision),
      { status: 400 },
    );
    assert(pendingUpdates(await w.row()).some((c) => c.after.includes("Sunday")));
    await chooseReview(w.store, "harbor-lofts", current.pageHash, current.decision.id, true, "everybody");
    assert(
      (await w.store.deskWithReviews("harbor-lofts")).reviews.some((c) => c.pending && c.after.includes("Sunday")),
    );
    assert(!pendingUpdates(await w.row()).some((change) => change.after.includes("Sunday")));
  } finally {
    await w.store.close();
  }
});

test("Tell nobody can dismiss a new date line or a removed rule without recording a message", async () => {
  const w = await world();
  try {
    w.set("Updated 5 January 2027\n\n" + w.page());
    let row = await w.row();
    const added = row.updates!.changes.find((change) => change.after.includes("Updated"))!;
    assert(added && !added.before);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, added.id);
    assert(!pendingUpdates(await w.row()).some((change) => change.id === added.id));
    assert.equal((await w.row()).actions.messageSentAt, null);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, added.id, true);
    assert((await w.row()).updates!.changes.some((change) => change.id === added.id && change.pending));
    w.set(
      originals["harbor-lofts"].replace("The roof terrace closes at **10:00 PM** and has no lighting after that.", ""),
    );
    row = await w.row();
    const removed = row.updates!.changes.find((change) => change.before.includes("roof terrace") && !change.after)!;
    assert(removed);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, removed.id);
    assert(!pendingUpdates(await w.row()).some((change) => change.id === removed.id));
  } finally {
    await w.store.close();
  }
});

test("copied update links are absolute through the real route, and literal closing tags stay text", async () => {
  const w = await world();
  const server = createServer((req, res) => serve(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    serve = handler(w.store, base);
  try {
    w.set(w.page().replace("$18", "$25") + "\n## House\nAttention: </textarea><p>Literal closing tags</p>.\n");
    await w.review();
    const row = (await w.store.desk("harbor-lofts", undefined, base))[0];
    assert(row.message.includes(`${base}/rules/harbor-lofts`));
    const page = await (await fetch(base + "/desk?building=harbor-lofts")).text();
    const messages = [...page.matchAll(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/g)].map((match) => match[1]);
    assert(messages.some((text) => text.includes(`${base}/rules/harbor-lofts`)));
    assert(messages.some((text) => text.includes("&lt;/textarea&gt;&lt;p&gt;Literal closing tags&lt;/p&gt;")));
    assert(!page.includes("</textarea><p>Literal closing tags"));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await w.store.close();
  }
});

test("a rules-only link and a quiz link each keep their shown page for later updates", async () => {
  for (const paused of [false, true]) {
    const w = await world();
    try {
      if (paused) w.set(w.page().replace("4:00 PM", "5:00 PM"));
      const guest = await w.store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Jo",
        arrivalDate: dayInZone("America/Bogota", w.now()),
      });
      const row = async () => (await w.store.desk("harbor-lofts")).find((row) => row.arrival.id === guest.id)!;
      const shown = await row();
      await w.store.mark(guest.id, null, "sent", "", shown.actions.revision, shown.updates!.copy);
      w.set(w.page().replace("$300", "$900"));
      const changed = await row();
      assert(changed.updates!.changes.some((change) => change.after.includes("$900")));
      assert(changed.message.includes("$900") && !changed.message.includes("$300"));
      assert(!changed.message.includes("Before:") && !changed.message.includes("Now:"));
    } finally {
      await w.store.close();
    }
  }
});

test("withdrawing the last help request clears New, but another open request keeps it", async () => {
  for (const written of [false, true]) {
    const w = await world();
    try {
      if (written) await w.mark("sent");
      const attempt = (await w.row()).attempt!;
      await w.store.reply(w.arrival.token, attempt.id, "parking", "help");
      await w.store.reply(w.arrival.token, attempt.id, "", "help");
      await w.store.reply(w.arrival.token, attempt.id, "parking", "works");
      const stillOpen = await w.row();
      assert.equal(stillOpen.actions.outcome, "reopened");
      assert(deskPage("harbor-lofts", [stillOpen], "", w.now()).includes("1 guest needs a message"));
      await w.store.reply(w.arrival.token, attempt.id, "", null);
      const withdrawn = await w.row(),
        html = deskPage("harbor-lofts", [withdrawn], "", w.now());
      assert.equal(withdrawn.actions.outcome, "");
      assert(!html.includes("<mark>New</mark>") && !html.includes("Asked for help"));
      assert(!withdrawn.message.includes("What can we do for you?"));
    } finally {
      await w.store.close();
    }
  }
});

test("a general help question sent once leaves waiting, Arranged and Undo without an empty copy field", async () => {
  const w = await world([], false);
  try {
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "", "help");
    assert((await w.row()).message.includes("What can we do for you?"));
    await w.mark("sent");
    const row = await w.row(),
      html = deskPage("harbor-lofts", [row], "", w.now());
    assert.equal(row.message, "");
    assert(html.includes("Waiting for a reply") && html.includes('value="arranged"') && html.includes("Undo send"));
    assert(!ownLine(html).includes("Copy message") && !ownLine(html).includes("Show message"));
    await w.mark("undo");
    assert((await w.row()).message.includes("What can we do for you?"));
  } finally {
    await w.store.close();
  }
});

test("a first message still contains the update when no other advice remains", () => {
  const message = guestMessage({
    hello: "Hi Sam.",
    arriving: "tomorrow",
    past: false,
    rules: "/rules/harbor-lofts",
    missed: [],
    unasked: [],
    help: [],
    tell: true,
    blank: false,
    page: "",
    stands: () => true,
    advice: ["Before: $18. Now: $25."],
    adviceRules: ["$25."],
  });
  assert(message.includes("Before: $18. Now: $25."));
});

test("an update keeps help and arrangements counted, with their normal day card and primary action", async () => {
  const w = await world(["parking"]);
  try {
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", "help");
    w.set(w.page().replace("4:00 PM", "5:00 PM"));
    const row = await w.row(),
      html = deskPage("harbor-lofts", [row], "", w.now());
    assert(html.includes("1 guest needs a message") && html.includes("Update not sent yet"));
    assert(ownLine(html).includes('class="arrival card"'));
    assert(ownLine(html).includes("Asked for help with parking"));
    assert(ownLine(html).includes('class="main" data-copy=') && ownLine(html).includes('value="arranged"'));
    assert(ownLine(html).includes("Coming by car"));
  } finally {
    await w.store.close();
  }
});

test("a current update asks once, and Undo restores unanswered help without closing the arrangement", async () => {
  const w = await world(["parking"]);
  try {
    await w.mark("sent");
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", "help");
    await w.mark("sent");
    assert.equal((await w.row()).actions.outcome, "");
    assert(deskPage("harbor-lofts", [await w.row()], "", w.now()).includes("Waiting for a reply"));
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", null);
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", "help");
    w.set(w.page().replace("4:00 PM", "5:00 PM"));
    await w.mark("arranged");
    await w.mark("undo");
    await w.mark("sent");
    const row = await w.row(),
      html = deskPage("harbor-lofts", [row], "", w.now());
    assert.equal(row.actions.outcome, "");
    assert(html.includes("Waiting for a reply") && ownLine(html).includes("Asked for help with parking"));
    assert(!row.actions.settledAt);
    w.set(w.page().replace("5:00 PM", "6:00 PM"));
    assert(!(await w.row()).message.includes("What can we do for you?"));
    await w.mark("undo");
    const undone = await w.row();
    assert.equal(undone.actions.outcome, "reopened");
    assert(undone.message.includes("What can we do for you?"));
  } finally {
    await w.store.close();
  }
});

test("a neutral heading keeps everybody, even when only car or animal words occur", () => {
  const stay = {
    parking: { answer: "yes" as const, ask: "Car?", says: "Car" },
    pets: { answer: "no" as const, ask: "Animal?", says: "Animal" },
  };
  for (const sentence of [
    "Guests with a dog or a car must register.",
    "Guests with a car or a dog must register.",
    "Dogs must not be left in a parked car.",
  ])
    assert.equal(ruleChanges("## Amenities\n", `## Amenities\n${sentence}`, stay).length, 1, sentence);
  assert.equal(
    ruleChanges("## Amenities\n", "## Amenities\nElectric cars may only be charged at the marked spot.", {
      parking: { answer: "no", ask: "Car?", says: "No car" },
    }).length,
    1,
  );
});

test("Same meaning leaves the current correction beside a wrong answer on the guest page", async () => {
  const w = await world(["noise"]);
  try {
    const before = "Two noise complaints in one stay end the stay without a refund.",
      after = before.replace("the stay", "your stay");
    assert(w.page().includes(before));
    w.set(w.page().replace(before, after));
    const row = await w.row(),
      edit = row.updates!.changes.find((c) => c.before.includes("Two noise complaints"))!;
    assert(edit);
    await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, edit.id);
    const attempt = (await w.row()).attempt!,
      html = resultPage(
        w.arrival,
        attempt,
        w.quiz,
        { rulesText: w.page() },
        false,
        w.now(),
        {},
        await audienceDecisions(w.store.db, "harbor-lofts"),
      );
    assert(html.includes(after));
    assert(!html.includes("House rule updates"));
  } finally {
    await w.store.close();
  }
});

test("first advice contains each new rule once, and later updates repeat no old correction", async () => {
  const w = await world(["parking", "noise"]);
  try {
    w.set(w.page().replace("costs **$18 per night**", "costs **$25 per night**"));
    let row = await w.row();
    assert.equal(row.message.split("$25 per night").length - 1, 1);
    assert(row.message.includes("towed") && row.message.includes("2.0 m"));
    await w.mark("sent");
    w.set(w.page().replace("costs **$25 per night**", "costs **$30 per night**"));
    row = await w.row();
    assert(row.message.includes("$25") && row.message.includes("$30"));
    assert(
      !row.message.includes("Two noise complaints") &&
        !row.message.includes("Vehicles taller") &&
        !row.message.includes("Please also check"),
    );
  } finally {
    await w.store.close();
  }
});

test("an update names the topic of an open help request once", async () => {
  const w = await world();
  try {
    await w.mark("sent");
    await w.store.reply(w.arrival.token, (await w.row()).attempt!.id, "parking", "help");
    w.set(w.page().replace("4:00 PM", "5:00 PM"));
    const text = (await w.row()).message;
    assert(text.includes("You asked for help with parking"));
    assert.equal((text.match(/just (?:reply|tell us) here\./gi) ?? []).length, 1);
    const html = deskPage("harbor-lofts", [await w.row()], "", w.now());
    assert(html.includes("Asked for help with parking") && html.includes("What can we do for you?"));
    await w.mark("sent");
    assert(!(await w.row()).message.includes("What can we do for you?"));
    w.set(w.page().replace("5:00 PM", "6:00 PM"));
    const later = await w.row();
    assert(!later.message.includes("What can we do for you?"));
    assert(!deskPage("harbor-lofts", [later], "", w.now()).includes("Also asks what help they need"));
  } finally {
    await w.store.close();
  }
});

test("a guest with an update is never folded into Nothing to do", async () => {
  const w = await world();
  try {
    await w.store.db.query("UPDATE attempts SET stay=$1 WHERE id=$2", [
      JSON.stringify(
        Object.fromEntries(
          ["parking", "pets", "visitors", "check-in"].map((id) => [id, { answer: "no", ask: "Question", says: "No" }]),
        ),
      ),
      (await w.row()).attempt!.id,
    ]);
    w.set(w.page().replace("4:00 PM", "5:00 PM"));
    const row = await w.row(),
      html = deskPage("harbor-lofts", [row], "", w.now());
    assert.equal(row.state, "ok");
    assert(!html.includes("Nothing to do (1)"));
    assert(ownLine(html).includes("Update not sent yet"));
  } finally {
    await w.store.close();
  }
});

test("a percentage and a fraction preserve their mathematical marks", () => {
  assert.notEqual(ruleKey("20%"), ruleKey("20"));
  assert.notEqual(ruleKey("1/2"), ruleKey("1,2"));
});

test("the desk API refuses a send without the identity of what was shown", async () => {
  const w = await world();
  const server = createServer((req, res) => serve(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    serve = handler(w.store, base);
  try {
    w.set(w.page().replace("costs **$18 per night**", "costs **$25 per night**"));
    const old = await w.row();
    w.set(w.page().replace("costs **$25 per night**", "costs **$30 per night**"));
    const response = await fetch(`${base}/api/desk/${w.arrival.id}/actions`, {
      method: "POST",
      headers: { origin: base, "content-type": "application/json" },
      body: JSON.stringify({
        attemptId: old.attempt!.id,
        action: "sent",
        initials: "",
        revision: old.actions.revision,
      }),
    });
    assert.equal(response.status, 409);
    const noDraftArrangement = await fetch(`${base}/api/desk/${w.arrival.id}/actions`, {
      method: "POST",
      headers: { origin: base, "content-type": "application/json" },
      body: JSON.stringify({
        attemptId: old.attempt!.id,
        action: "arranged",
        revision: old.actions.revision,
        pageHash: old.updates!.copy.pageHash,
      }),
    });
    assert.equal(noDraftArrangement.status, 409);
    const foreign = await rememberPage(w.store.db, "pine-court", originals["pine-court"], w.now());
    for (const pageHash of ["unknown", foreign]) {
      const refused = await fetch(`${base}/api/desk/${w.arrival.id}/actions`, {
        method: "POST",
        headers: { origin: base, "content-type": "application/json" },
        body: JSON.stringify({
          attemptId: old.attempt!.id,
          action: "sent",
          revision: old.actions.revision,
          messageKind: "message",
          pageHash,
        }),
      });
      assert.equal(refused.status, 409);
    }
    assert.equal((await w.row()).updates!.history.length, 0);
    assert.equal(pendingUpdates(await w.row()).length, 1);
    const other = await w.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Another booking",
      arrivalDate: w.arrival.arrivalDate,
    });
    const otherCopy = (await w.store.desk("harbor-lofts")).find((row) => row.arrival.id === other.id)!.updates!.copy;
    for (const draftId of ["unknown", otherCopy.draftId]) {
      const refused = await fetch(`${base}/api/desk/${w.arrival.id}/actions`, {
        method: "POST",
        headers: { origin: base, "content-type": "application/json" },
        body: JSON.stringify({ attemptId: old.attempt!.id, action: "sent", revision: old.actions.revision, draftId }),
      });
      assert.equal(refused.status, 409);
    }
    const accepted = await fetch(`${base}/api/desk/${w.arrival.id}/actions`, {
      method: "POST",
      headers: { origin: base, "content-type": "application/json" },
      body: JSON.stringify({
        attemptId: old.attempt!.id,
        action: "sent",
        revision: old.actions.revision,
        draftId: old.updates!.copy.draftId,
      }),
    });
    assert.equal(accepted.status, 200);
    assert.equal((await w.row()).updates!.history[0].pageHash, old.updates!.copy.pageHash);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await w.store.close();
  }
});

test("desk reads keep a page once and record no message until an actual press", async () => {
  const w = await world();
  try {
    for (let i = 0; i < 3; i++) await w.row();
    const count = async (table: string) =>
      Number((await w.store.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    assert.equal(await count("desk_journal"), 0);
    assert.equal(await count("rule_pages"), 1);
    await w.mark("sent");
    for (let i = 0; i < 3; i++) await w.row();
    assert.equal(await count("desk_journal"), 1);
    await w.mark("arranged");
    await w.mark("sent");
    await w.mark("undo");
    const row = await w.row();
    assert.equal(await count("desk_journal"), 3);
    assert(row.actions.settledAt);
    assert.equal(row.updates!.history.filter((mark) => mark.undoneAt).length, 1);
    const columns = (
      await w.store.db.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name='desk_journal'",
      )
    ).rows.map((r) => r.column_name);
    assert(!columns.includes("body") && !columns.includes("body_hash"));
    assert(!deskPage("harbor-lofts", [row], "", w.now()).includes("Message history"));
  } finally {
    await w.store.close();
  }
});

test("an outdated form on the same page cannot answer a newer help request", async () => {
  const w = await world(["parking"]);
  try {
    await w.mark("sent");
    const old = await w.row();
    await w.store.reply(w.arrival.token, old.attempt!.id, "parking", "help");
    await assert.rejects(
      w.store.mark(w.arrival.id, old.attempt!.id, "sent", "", old.actions.revision, old.updates!.copy),
      { code: "desk_changed" },
    );
    assert.equal((await w.row()).actions.outcome, "reopened");
    assert.equal((await w.row()).updates!.history.length, 1);
  } finally {
    await w.store.close();
  }
});

test("a stale first send preserves help requested after the message was copied", async () => {
  const w = await world();
  try {
    const original = w.page(),
      changed = original.replace("4:00 PM", "5:00 PM");
    w.set(changed);
    const copied = await w.row();
    assert.equal(copied.updates!.history.length, 0);
    await w.store.reply(w.arrival.token, copied.attempt!.id, "parking", "help");
    w.set(original);
    await w.store.mark(w.arrival.id, copied.attempt!.id, "sent", "", copied.actions.revision, copied.updates!.copy);
    let row = await w.row(),
      html = deskPage("harbor-lofts", [row], "", w.now());
    assert.equal(row.updates!.baselineHash, copied.updates!.copy.pageHash);
    assert.equal(pendingUpdates(row).length, 1);
    assert(html.includes("1 guest needs a message") && !html.includes("Waiting for a reply"));
    assert(ownLine(html).includes("Asked for help with parking"));
    w.set(changed);
    row = await w.row();
    html = deskPage("harbor-lofts", [row], "", w.now());
    assert.equal(pendingUpdates(row).length, 0);
    assert(html.includes("1 guest needs a message") && ownLine(html).includes('value="sent"'));
    await w.mark("sent");
    row = await w.row();
    assert(deskPage("harbor-lofts", [row], "", w.now()).includes("Waiting for a reply"));
    await w.mark("undo");
    row = await w.row();
    assert(deskPage("harbor-lofts", [row], "", w.now()).includes("1 guest needs a message"));
  } finally {
    await w.store.close();
  }
});

for (const update of [false, true])
  test(`a stale first ${update ? "update" : "ordinary message"} does not answer newer help after a comma edit`, async () => {
    const w = await world();
    try {
      if (update) w.set(w.page().replace("4:00 PM", "5:00 PM"));
      const copied = await w.row();
      await w.store.reply(w.arrival.token, copied.attempt!.id, "parking", "help");
      w.set(w.page().replace("every day", ", every day"));
      await w.store.mark(w.arrival.id, copied.attempt!.id, "sent", "", copied.actions.revision, copied.updates!.copy);
      await reviewPending(w.store, "harbor-lofts", "unchanged");
      if (!update) {
        w.set(w.page().replace("4:00 PM", "5:00 PM"));
        const row = await w.row(),
          edit = pendingUpdates(row)[0];
        await chooseReview(w.store, "harbor-lofts", row.updates!.pageHash, edit.id);
      }
      const row = await w.row(),
        html = deskPage("harbor-lofts", [row], "", w.now());
      assert.equal(pendingUpdates(row).length, 0);
      assert(html.includes("1 guest needs a message") && !html.includes("Waiting for a reply"));
      assert(ownLine(html).includes("Asked for help with parking") && ownLine(html).includes('value="sent"'));
      await w.mark("sent");
      assert(deskPage("harbor-lofts", [await w.row()], "", w.now()).includes("Waiting for a reply"));
    } finally {
      await w.store.close();
    }
  });

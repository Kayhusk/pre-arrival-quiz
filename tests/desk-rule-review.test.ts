import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { config } from "../src/config.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { handler } from "../src/http.ts";
import { requestId } from "../src/idempotency.ts";
import { topicsOf } from "../src/stay.ts";
import { reviewPending } from "./desk-fixture.ts";
import { changesPanel, changeAudience } from "../src/updates-view.ts";

const pages = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));
async function world() {
  let page = pages["harbor-lofts"],
    tick = 0;
  const now = () => new Date(Date.parse("2026-12-30T20:00:00Z") + tick++);
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : pages[id]), now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => pages[id]) });
  let base = "";
  const server = createServer((req, res) => handler(store, base)(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  async function add(name: string, car: boolean) {
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: name,
      arrivalDate: "2026-12-31",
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
            optionIds:
              topicsOf(q, config.topics).includes("parking") && car
                ? [q.options.find((o) => !q.correctOptionIds.includes(o.id))!.id]
                : q.correctOptionIds,
            unsure: false,
          },
        ]),
      ),
    );
    await store.submit(arrival.token, attempt.id, attempt.revision);
    return arrival;
  }
  const desk = () => store.deskWithReviews("harbor-lofts");
  const get = async () => (await fetch(`${base}/desk?building=harbor-lofts`)).text();
  const send = async (id: string) => {
    const row = (await desk()).rows.find((row) => row.arrival.id === id)!;
    await store.mark(id, row.attempt!.id, "sent", "", row.actions.revision, row.updates!.copy);
  };
  const post = (data: Record<string, string>) =>
    fetch(`${base}/desk/audience`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ requestId: requestId(), buildingId: "harbor-lofts", ...data }),
    });
  return {
    store,
    base,
    add,
    desk,
    get,
    send,
    post,
    edit: (find: string, replace: string) => {
      assert(page.includes(find));
      page = page.replace(find, replace);
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
    },
  };
}
const card = (html: string, id: string) =>
  html
    .slice(html.indexOf(`id="arrival-${id}"`))
    .split('<li class="arrival')[0]
    .split("</section>")[0];

test("an unsent clock change stays in the review list after an unrelated wording decision", async () => {
  const w = await world();
  try {
    const sam = await w.add("Sam", true);
    const mia = await w.add("Mia", false);
    await w.send(sam.id);
    await w.send(mia.id);
    w.edit("Quiet hours are **10:00 PM", "Quiet hours are **11:00 PM");
    await w.desk();
    w.edit("Trash goes down the chute on each floor.", "Use the chute on each floor for trash.");
    await reviewPending(w.store, "harbor-lofts", "unchanged");
    const { rows, reviews } = await w.desk();
    assert(rows.every((row) => row.message.includes("11:00 PM")));
    const noise = reviews.find((change) => /quiet hours/i.test(change.before));
    assert(noise, "the list must retain the clock change while messages still owe it");
    const html = (await w.get()).split('id="rule-updates"')[1] ?? "";
    assert.match(html.replace(/<[^>]*>/g, ""), /11:00 PM/);
    assert.match(html, /Change who this is for/);
    await w.store.setAudience("harbor-lofts", noise.pageHash, noise.id, false, "unchanged", noise.revision);
    const changed = (await w.desk()).rows;
    assert.doesNotMatch(changed.find((row) => row.arrival.id === sam.id)!.message, /11:00 PM/);
    assert.doesNotMatch(changed.find((row) => row.arrival.id === mia.id)!.message, /11:00 PM/);
  } finally {
    await w.close();
  }
});

test("Nobody feedback describes this answer even while an earlier update is owed", async () => {
  const w = await world();
  try {
    const sam = await w.add("Sam", true);
    await w.send(sam.id);
    w.edit("Quiet hours are **10:00 PM", "Quiet hours are **11:00 PM");
    await w.desk();
    w.edit("Trash goes down the chute on each floor.", "Use the chute on each floor for trash.");
    const change = (await w.desk()).reviews.find((c) => c.pending)!;
    const response = await w.post({
      changeId: change.id,
      pageHash: change.pageHash,
      revision: change.revision,
      state: "unchanged",
    });
    assert.equal(response.status, 303);
    const html = await (await fetch(new URL(response.headers.get("location")!, w.base))).text();
    assert.match(html, /Saved\. Nobody needs a message about this change\./);
    assert.match(html, /Noise changed/);
    assert.doesNotMatch(html, /Saved\. 1 guest needs a message now/);
  } finally {
    await w.close();
  }
});

test("the next arrival keeps weekday and month capitals in the open question", async () => {
  const w = await world();
  try {
    await w.add("Sam", true);
    w.edit("## Noise", "## Noise\n- Please close the courtyard gate at night.");
    const { rows, reviews } = await w.desk();
    const panel = changesPanel(
      "harbor-lofts",
      rows.map((row) => ({ ...row, arrival: { ...row.arrival, arrivalDate: "2027-01-08" } })),
      new Date("2026-12-30T20:00:00Z"),
      { guest: "", did: "", review: true },
      reviews,
    );
    assert.match(panel.notice, /Sam arrives Fri, Jan 8/);
  } finally {
    await w.close();
  }
});

for (const sent of [false, true])
  test(
    "an open question names " +
      (sent ? "the decision rather than an already sent message" : "the waiting first message"),
    async () => {
      const w = await world();
      try {
        const sam = await w.add("Sam", true);
        if (sent) await w.send(sam.id);
        w.edit(
          "Vehicles taller than **2.0 m** do not fit in the garage.",
          "The garage cannot take vehicles taller than **2.0 m**.",
        );
        const html = card(await w.get(), sam.id);
        assert.match(
          html,
          sent
            ? /A rule changed\. First say who needs to know\./
            : /This message waits\. First say who the rule change is for\./,
        );
        if (sent) assert.doesNotMatch(html, /This message waits/);
      } finally {
        await w.close();
      }
    },
  );

test("a sent removal is informed, while a new booking's first link proves no removal message", async () => {
  const w = await world();
  try {
    const sam = await w.add("Sam", true);
    await w.send(sam.id);
    const link = await w.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Link guest",
      arrivalDate: "2026-12-31",
    });
    const sendLink = async () => {
      const row = (await w.desk()).rows.find((row) => row.arrival.id === link.id)!;
      await w.store.mark(link.id, null, "sent", "", row.actions.revision, row.updates!.copy);
    };
    await sendLink();
    w.edit("- Street parking is metered from 8:00 AM to 8:00 PM, Monday to Saturday, and free on Sundays.\n", "");
    await reviewPending(w.store, "harbor-lofts", "everybody");
    const removal = (await w.desk()).reviews.find((c) => !c.unit.after)!;
    await w.send(sam.id);
    assert.match((await w.desk()).rows.find((row) => row.arrival.id === link.id)!.message, /no longer applies/);
    await sendLink();
    const fresh = await w.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "New guest",
      arrivalDate: "2026-12-31",
    });
    const before = (await w.desk()).rows.find((row) => row.arrival.id === fresh.id)!;
    assert.doesNotMatch(before.message, /no longer applies/);
    await w.store.mark(fresh.id, null, "sent", "", before.actions.revision, before.updates!.copy);
    const { rows, reviews } = await w.desk();
    const current = reviews.find((c) => c.id === removal.id)!;
    const audience = changeAudience(current, rows);
    assert.deepEqual(audience.leftOut.find(({ row }) => row.arrival.id === sam.id)!.reasons, ["Already informed"]);
    assert.deepEqual(audience.leftOut.find(({ row }) => row.arrival.id === link.id)!.reasons, ["Already informed"]);
    assert.deepEqual(audience.leftOut.find(({ row }) => row.arrival.id === fresh.id)!.reasons, [
      "Not in the rules they got last",
    ]);
    const sent = rows.find((row) => row.arrival.id === sam.id)!;
    await w.store.mark(sam.id, sent.attempt!.id, "undo", "", sent.actions.revision);
    const undone = await w.desk();
    assert(
      changeAudience(
        undone.reviews.find((c) => c.id === removal.id)!,
        undone.rows,
      ).toTell.some((row) => row.arrival.id === sam.id),
    );
  } finally {
    await w.close();
  }
});

test("a guest who knew everything never has an imaginary first message waiting", async () => {
  const w = await world();
  try {
    const mia = await w.add("Mia", false);
    const before = (await w.desk()).rows.find((row) => row.arrival.id === mia.id)!;
    assert.equal(before.state, "ok");
    assert.equal(before.message, "");
    assert.equal(before.actions.messageSentAt, null);
    w.edit("## Noise", "## Noise\n- Please close the courtyard gate at night.");
    const html = card(await w.get(), mia.id);
    assert.match(html, /A rule changed\. First say who needs to know\./);
    assert.doesNotMatch(html, /This message waits/);
  } finally {
    await w.close();
  }
});

test("renaming a section cannot retire an unsent price or ask about it again", async () => {
  const w = await world();
  try {
    const sam = await w.add("Sam", true);
    const mia = await w.add("Mia", false);
    await w.send(sam.id);
    await w.send(mia.id);
    w.edit("$18 per night", "$25 per night");
    await w.desk();
    const list =
      "Before you arrive, drivers must send the front desk:\n- the license plate of the car\n- the height of the vehicle\n";
    w.edit("expense.\n", "expense.\n" + list);
    await w.desk();
    w.edit(list, "\n" + list);
    await reviewPending(w.store, "harbor-lofts", "parking");
    w.edit(
      "Vehicles taller than **2.0 m** do not fit in the garage.",
      "The garage cannot take vehicles taller than **2.0 m**.",
    );
    await reviewPending(w.store, "harbor-lofts", "unchanged");
    const price = async () => {
      const { rows } = await w.desk();
      assert.match(
        rows.find((r) => r.arrival.id === sam.id)!.message,
        /Before:[^]*\$18 per night[^]*Now:[^]*\$25 per night/,
      );
      assert.doesNotMatch(rows.find((r) => r.arrival.id === mia.id)!.message, /\$25 per night/);
    };
    await price();
    w.edit("## Parking", "## Cars and garage");
    const questions = (await w.desk()).reviews.filter((c) => c.pending);
    assert.deepEqual(
      questions.map((c) => c.labelChange?.kind),
      ["heading"],
    );
    await price();
    const [heading] = questions;
    await w.store.setAudience("harbor-lofts", heading.pageHash, heading.id, false, "unchanged", heading.revision);
    assert.deepEqual(
      (await w.desk()).reviews.filter((c) => c.pending).map((c) => c.after),
      [],
    );
    await price();
    const row = (await w.desk()).rows.find((r) => r.arrival.id === sam.id)!;
    const guest = await (await fetch(w.base + "/guest/" + sam.token + "/attempts/" + row.attempt!.id)).text();
    assert.match(guest, /\$25 per night[^]*What it said before[^]*\$18 per night/);
    assert.doesNotMatch(guest, /no longer applies/);
    const today = row.issues.flatMap((issue) => issue.says).join(" ");
    assert.match(today, /\$25 per night/);
    assert.doesNotMatch(today, /no longer in the house rules|\$18 per night/);
    await w.send(sam.id);
    assert.equal((await w.desk()).rows.find((r) => r.arrival.id === sam.id)!.message, "");
  } finally {
    await w.close();
  }
});

test("the desk names the missing line instead of casting doubt on every rule on the guest card", async () => {
  const w = await world();
  try {
    await w.add("Sam", true);
    const height = "Vehicles taller than **2.0 m** do not fit in the garage.";
    w.edit("- " + height + "\n", "");
    const [row] = (await w.desk()).rows;
    const words = row.issues.flatMap((issue) => issue.says);
    assert(
      words.includes("No longer in the house rules: Vehicles taller than 2.0 m do not fit in the garage."),
      JSON.stringify(words),
    );
  } finally {
    await w.close();
  }
});

test("each question about a new list shows the line its answer decides", async () => {
  const w = await world();
  try {
    w.edit("## Emergencies", "## New restrictions\nNever bring these:\n- Glass.\n- Drones.\n\n## Emergencies");
    const desk = await w.desk();
    const html = await w.get();
    for (const [own, other] of [
      ["Glass.", "Drones."],
      ["Drones.", "Glass."],
    ]) {
      const review = desk.reviews.find((review) => review.unit.after === own.toLowerCase().replace(".", ""))!;
      assert(review, own);
      const article = html.slice(html.indexOf(`id="review-${review.id}"`)).split("</article>")[0];
      assert(article.includes("Never bring these:"), article);
      assert(article.includes(own), article);
      assert(!article.includes(other), article);
    }
  } finally {
    await w.close();
  }
});

test("a fee replacement never marks unchanged check-in wording as changed", async () => {
  const w = await world();
  try {
    w.edit(
      "## Emergencies",
      "## Locker fees\nCheck-in is at **3:00 PM**. Leave both keys on the counter. A missing key costs $60.\n\n## Emergencies",
    );
    await reviewPending(w.store, "harbor-lofts");
    w.edit("A missing key costs $60.", "Fees at check-out:\n- Missing key: $90\n- Lock change: $40\n");
    const desk = await w.desk();
    const changed = desk.reviews.find((review) => review.unit.before.includes("missing key costs"))!;
    assert(changed);
    const html = await w.get();
    const article = html.slice(html.indexOf(`id="review-${changed.id}"`)).split("</article>")[0];
    assert(article.includes("Check-in is at 3:00 PM."), article);
    assert.doesNotMatch(article, /<mark class="word-change">[^<]*(?:Check-in|3:00|Leave both keys)/);
    assert.match(article.replace(/<[^>]*>/g, ""), /missing key costs|Missing key:/);
  } finally {
    await w.close();
  }
});

test("one guest, one due message and count; today's marked price stays on the card after sending", async () => {
  const w = await world();
  try {
    const sam = await w.add("Sam", true),
      mia = await w.add("Mia", false);
    await w.send(sam.id);
    await w.send(mia.id);
    w.edit("**$18 per night**", "**$25 per night**");
    let html = await w.get(),
      own = card(html, sam.id);
    assert.match(html, /<p class="sum">1 guest needs a message<\/p>/);
    assert.match(own, /Update not sent yet/);
    assert.match(own, /went out before this change/);
    assert.match(own, /<mark class="word-change">\$25<\/mark>/);
    assert.equal((own.match(/data-copy=/g) ?? []).length, 1);
    assert.equal((own.match(/value="sent"/g) ?? []).length, 1);
    assert.equal((html.match(/id="m-/g) ?? []).length, 1);
    assert(!html.includes('id="update-'));
    assert(html.indexOf(`id="arrival-${sam.id}"`) < html.indexOf('id="rule-updates"'));
    const staleFeedback = await (await fetch(`${w.base}/desk?building=harbor-lofts&guest=${sam.id}&did=sent`)).text();
    assert(!card(staleFeedback, sam.id).includes(">Marked as sent.</p>"));
    await w.send(sam.id);
    html = await w.get();
    own = card(html, sam.id);
    assert(!own.includes("data-copy=") && !own.includes('value="sent"'));
    assert.match(own, /\$25 per night/);
    assert.match(html, /Everybody has been told/);
    w.edit("**$25 per night**", "**$18 per night**");
    html = await w.get();
    own = card(html, sam.id);
    assert.deepEqual(
      [...own.matchAll(/<mark class="word-change">([^<]+)<\/mark>/g)].map((match) => match[1]),
      ["$18"],
    );
    assert.match(html.slice(html.indexOf('id="rule-updates"')), />Mia<\/a> · No car/);
  } finally {
    await w.close();
  }
});

test("a pending sentence has seven unselected choices; HTTP Save, stale Save and Undo use its revision", async () => {
  const w = await world();
  try {
    const sam = await w.add("Sam", true);
    await w.send(sam.id);
    w.edit("must be booked in advance", "must be booked a day ahead");
    let html = await w.get(),
      own = card(html, sam.id);
    assert.match(html, /First say who a rule change is for/);
    assert.match(html, /data-review-toggle[^>]*>[\s\S]*?Choose who needs to know/);
    assert.equal((html.match(/type="radio"/g) ?? []).length, 7);
    assert(!/type="radio"[^>]*checked/.test(html));
    assert.match(own, /booked a day ahead/);
    assert.match(own, /A rule changed\. First say who needs to know\./);
    assert(!own.includes("data-copy=") && !own.includes('value="sent"'));
    const review = (await w.desk()).reviews.find((c) => c.pending)!;
    const fields = { pageHash: review.pageHash, changeId: review.id, revision: review.revision };
    assert.match((await w.post(fields)).headers.get("location")!, /did=pick/);
    const saved = await w.post({ ...fields, state: "parking" });
    assert.equal(saved.status, 303);
    assert(saved.headers.get("location")!.endsWith("#content"));
    html = await w.get();
    own = card(html, sam.id);
    assert.match(own, /data-copy=/);
    assert.match((await w.post({ ...fields, state: "everybody" })).headers.get("location")!, /did=review_changed/);
    const decided = (await w.desk()).reviews.find((c) => c.id === review.id)!;
    assert(decided.decision);
    const undone = await w.post({
      pageHash: decided.pageHash,
      changeId: decided.decision.id,
      revision: decided.revision,
      state: "undo-parking",
    });
    assert.equal(undone.status, 303);
    const afterUndo = await (await fetch(w.base + undone.headers.get("location")!)).text();
    assert.match(afterUndo, />Undone\.</);
    assert(!afterUndo.includes("Saved."));
    assert((await w.desk()).reviews.some((c) => c.pending));
  } finally {
    await w.close();
  }
});

test("the building asks about an edit with no bookings", async () => {
  const w = await world();
  try {
    await w.desk();
    w.edit(
      "Vehicles taller than **2.0 m** do not fit in the garage.",
      "Ask at the desk before bringing a tall vehicle.",
    );
    const html = await w.get();
    assert.match(html, /Choose who needs to know/);
    assert(!html.includes(" arrives "));
    assert.match(html, /No guests/);
    assert.match(html, /No bookings yet\./);
  } finally {
    await w.close();
  }
});

test("explain the group counts only when they include an unanswered trip question", async () => {
  const w = await world();
  try {
    const mia = await w.add("Mia", false);
    await w.send(mia.id);
    w.edit("## Parking", "## Cars and parking");
    const note = "Guests who haven&#39;t told us yet count in every group they might belong to.";
    const answered = await w.get();
    assert.match(answered, /The heading changed/);
    assert(!answered.includes(note));
    await w.store.createArrival({ buildingId: "harbor-lofts", guestName: "Ana", arrivalDate: "2026-12-31" });
    const withAna = await w.get();
    assert.match(withAna, /Guests with a car · 1 guest/);
    assert(withAna.includes(note));
  } finally {
    await w.close();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { config, getBuilding } from "../src/config.ts";
import { addDays, arrivalDay, dayInZone } from "../src/dates.ts";
import { deskPage } from "../src/desk-view.ts";
import { topicsOf } from "../src/stay.ts";

const building = "harbor-lofts";
const original = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));
async function world() {
  let page = original[building],
    tick = 0;
  let zero = Date.now();
  const now = () => new Date(zero + tick++);
  const store = new Store("memory://", (id) => (id === building ? page : original[id]), now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => original[id]) });
  const today = dayInZone(getBuilding(building).timeZone, now());
  return {
    store,
    now,
    today,
    nextDay: () => {
      zero += 86400000;
    },
    change: (hour: string) => {
      page = original[building].replace("**10:00 PM to 8:00 AM**", `**${hour} to 8:00 AM**`);
    },
  };
}

test("an already started guest can keep answering while a new guest gets only the current rules", async () => {
  const w = await world();
  try {
    const arrival = await w.store.createArrival({
      buildingId: building,
      guestName: "Ana",
      arrivalDate: addDays(w.today, 2),
    });
    const attempt = await w.store.start(arrival.token);
    w.change("9:00 PM");
    const fresh = await w.store.createArrival({
      buildingId: building,
      guestName: "Ben",
      arrivalDate: addDays(w.today, 2),
    });
    const desk = await w.store.deskWithReviews(building);
    const begun = desk.rows.find((row) => row.arrival.id === arrival.id)!,
      newer = desk.rows.find((row) => row.arrival.id === fresh.id)!;
    const own = (row: typeof begun) => {
      const html = deskPage(building, [row], "", w.now(), undefined, desk.reviews);
      return html.slice(html.indexOf(`id="arrival-${row.arrival.id}"`));
    };
    assert.match(begun.message, /questions/);
    assert(own(begun).includes("Started, but hasn&#39;t sent the answers"));
    assert(!own(begun).includes("Can&#39;t answer the questions right now"));
    assert(own(newer).includes("Can&#39;t answer the questions right now"));
    assert(own(newer).includes("The house rules changed, and there are no new questions yet."));
    assert.doesNotMatch(newer.message, /answer.*questions/i);
    const quiz = await w.store.quiz(attempt.quizId);
    const saved = await w.store.save(
      arrival.token,
      attempt.id,
      attempt.revision,
      Object.fromEntries(quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }])),
    );
    await w.store.submit(arrival.token, saved.id, saved.revision);
    assert((await w.store.latest(arrival.id))!.submittedAt);
  } finally {
    await w.store.close();
  }
});

for (const kind of [
  "sent",
  "all correct",
  "first correction",
  "help",
  "blank",
  "ask",
  "arranged",
  "link",
  "later link",
  "already arrived",
] as const)
  test(`a rule update tells its purpose and stay: ${kind}`, async () => {
    const w = await world();
    try {
      const arrival = await w.store.createArrival({
        buildingId: building,
        guestName: "Sam",
        arrivalDate: addDays(w.today, kind === "already arrived" ? 0 : 2),
      });
      let attempt = null;
      if (kind !== "link" && kind !== "later link") {
        attempt = await w.store.start(arrival.token);
        if (kind !== "ask")
          attempt = await w.store.saveStay(arrival.token, attempt.id, attempt.revision, {
            parking: kind === "all correct" ? "no" : "yes",
            pets: "no",
            visitors: "no",
            "check-in": "no",
          });
        const quiz = await w.store.quiz(attempt.quizId);
        if (kind !== "blank")
          attempt = await w.store.save(
            arrival.token,
            attempt.id,
            attempt.revision,
            Object.fromEntries(
              quiz.questions.map((q) => [
                q.id,
                {
                  optionIds:
                    kind === "first correction" && topicsOf(q, config.topics).includes("parking")
                      ? [q.options.find((o) => !q.correctOptionIds.includes(o.id))!.id]
                      : q.correctOptionIds,
                  unsure: false,
                },
              ]),
            ),
          );
        await w.store.submit(arrival.token, attempt.id, attempt.revision, kind === "blank");
      }
      const row = async () => (await w.store.desk(building)).find((row) => row.arrival.id === arrival.id)!;
      const mark = async (action: string) => {
        const current = await row();
        await w.store.mark(
          arrival.id,
          attempt?.id ?? null,
          action,
          "",
          current.actions.revision,
          current.updates!.copy,
        );
      };
      if (["sent", "link", "later link", "already arrived"].includes(kind)) await mark("sent");
      if (kind === "arranged") await mark("arranged");
      if (kind === "help") await w.store.reply(arrival.token, attempt!.id, "parking", "help");
      if (kind === "already arrived") w.nextDay();
      w.change("9:00 PM");
      if (kind === "later link") {
        await mark("sent");
        w.change("8:00 PM");
      }
      const current = await row(),
        text = current.message;
      assert.match(text, /The house rules have changed\.|the house rules have changed\./);
      assert.match(text.split("\n\n")[0], /house rules have changed\./);
      assert(text.indexOf("house rules have changed") < text.indexOf("9:00 PM") || kind === "later link", text);
      if (kind === "already arrived") assert.doesNotMatch(text, /You arrive/);
      else {
        assert(text.includes(arrivalDay(arrival.arrivalDate, w.today)), text);
        assert.equal((text.match(/You arrive/g) ?? []).length, 1, text);
      }
      assert.doesNotMatch(text, /since we sent you the link|another update/);
    } finally {
      await w.store.close();
    }
  });

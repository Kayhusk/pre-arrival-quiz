import { readRules } from "./store-fixture.ts";
import { readFileSync } from "node:fs";
import type { Quiz } from "../src/model.ts";
import { Store as RuntimeStore } from "../src/store.ts";
import { installSamples } from "../src/demo.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "./store-fixture.ts";
import { deskPage, managerPage } from "../src/staff.ts";
import { addDays, dayInZone, shortDay } from "../src/dates.ts";
import { config, getBuilding } from "../src/config.ts";
import { topicsOf } from "../src/stay.ts";
import { h, resultPage } from "../src/views.ts";
import type { StayAnswer } from "../src/stay.ts";

const today = dayInZone(getBuilding("harbor-lofts").timeZone);
type Trip = Record<string, StayAnswer>;
async function guest(
  store: Store,
  name: string,
  days: number,
  wrong: string[] | null,
  unsure: string[] = [],
  trip?: Trip,
) {
  const arrival = await store.createArrival({
    buildingId: "harbor-lofts",
    guestName: name,
    arrivalDate: addDays(today, days),
  });
  if (!wrong) return arrival;
  let attempt = await store.start(arrival.token);
  const quiz = await store.quiz(attempt.quizId);
  if (trip) attempt = await store.saveStay(arrival.token, attempt.id, 0, trip);
  const answers = Object.fromEntries(
    quiz.questions.map((q) => [
      q.id,
      unsure.includes(q.id)
        ? { optionIds: [], unsure: true }
        : {
            optionIds: wrong.includes(q.id)
              ? [q.options.find((o) => !q.correctOptionIds.includes(o.id))!.id]
              : q.correctOptionIds,
            unsure: false,
          },
    ]),
  );
  const saved = await store.save(arrival.token, attempt.id, attempt.revision, answers);
  await store.submit(arrival.token, attempt.id, saved.revision);
  return arrival;
}
const at = "http://127.0.0.1:8813";
const cardOf = (page: string, name: string) => {
  const from = page.indexOf(`<h3>${name}`),
    end = page.indexOf('<li class="arrival', from);
  assert(from > 0, name);
  return page.slice(page.lastIndexOf('<li class="arrival', from), end < 0 ? undefined : end).split("</section>")[0];
};

test("every Copy button identifies its shown draft even outside a form", async () => {
  const store = new Store();
  await store.init();
  try {
    const arrival = await guest(store, "First advice", 1, ["early-check-in"]),
      link = await guest(store, "Link only", 1, null),
      past = await guest(store, "Already arrived", 0, ["early-check-in"]);
    await store.db.query("UPDATE arrivals SET arrival_date=$2 WHERE id=$1", [past.id, addDays(today, -1)]);
    let rows = await store.desk("harbor-lofts");
    const check = (page: string, required: string[]) => {
      const buttons = [...page.matchAll(/<button\b[^>]*data-copy="([^"]+)"[^>]*>/g)];
      for (const id of required)
        assert(
          buttons.some((button) => button[1].slice(2) === id),
          `Copy for ${id}`,
        );
      for (const [tag, target] of buttons) {
        const row = rows.find((row) => row.arrival.id === target.slice(2))!;
        assert(tag.includes(`data-draft-id="${row.updates!.copy.draftId}"`), tag);
      }
    };
    check(deskPage("harbor-lofts", rows, at), [arrival.id, link.id, past.id]);
    for (const id of [arrival.id, link.id, past.id]) {
      const shown = rows.find((row) => row.arrival.id === id)!;
      await store.mark(id, shown.attempt?.id ?? null, "sent", "", shown.actions.revision, shown.updates!.copy);
    }
    store.source = (id) => readRules(id).replace("4:00 PM", "5:00 PM");
    rows = await store.desk("harbor-lofts");
    check(deskPage("harbor-lofts", rows, at), [arrival.id, link.id, past.id]);
    assert(deskPage("harbor-lofts", rows, at).includes(`data-copy="m-${link.id}"`));
    for (const row of rows) row.updates!.copy.pageHash = null;
    const withoutRules = deskPage("harbor-lofts", rows, at);
    for (const [tag] of withoutRules.matchAll(/<button\b[^>]*data-copy="([^"]+)"[^>]*>/g))
      assert(tag.includes('data-draft-id=""'), "a draft without a rules page cannot be kept by Copy");
  } finally {
    await store.close();
  }
});

test("the desk goes by day: nobody who comes today or tomorrow and still needs something is folded away", async () => {
  const store = new Store();
  await store.init();
  try {
    await guest(store, "Tomorrow Contact", 1, ["parking", "animals", "early-check-in", "gym"]);
    await guest(store, "Tomorrow None", 1, null);
    await guest(store, "Today None", 0, null);
    await guest(store, "Later Contact", 6, ["parking"]);
    await guest(store, "Tomorrow Noise", 1, ["noise"]);
    await guest(store, "Tomorrow Fine", 1, [], [], { parking: "no", pets: "no", visitors: "no", "check-in": "no" });
    await guest(store, "Soon None", 2, null);
    await guest(store, "Soon Noise", 2, ["noise"]);
    const page = deskPage("harbor-lofts", await store.desk("harbor-lofts"), at);
    const order = [
      "<h2>Today",
      "<h3>Today None",
      "<h2>Tomorrow",
      "<h3>Tomorrow Contact",
      "<h3>Tomorrow Noise",
      "<h3>Tomorrow None",
      "Hasn&#39;t started the questions",
      "<h3>Tomorrow Fine",
      "<h3>Soon Noise",
      "<h3>Soon None",
      "<h3>Later Contact",
    ].map((text) => page.indexOf(text, text.startsWith("Hasn") ? page.indexOf("<h2>Tomorrow") : 0));
    assert(
      order.every((i) => i > 0),
      JSON.stringify(order),
    );
    assert.deepEqual(
      order,
      order.toSorted((a, b) => a - b),
    );
    assert(page.includes("7 guests need a message"));
    for (const name of [
      "Today None",
      "Tomorrow Contact",
      "Tomorrow Noise",
      "Tomorrow None",
      "Soon Noise",
      "Soon None",
      "Later Contact",
    ]) {
      const shown = cardOf(page, name);
      assert(shown.startsWith('<li class="arrival card"') && shown.includes("data-copy="), name);
    }
    // A bare name under "Nothing to do" would hide what the guest brings.
    const fine = (await store.desk("harbor-lofts")).find((r) => r.arrival.guestName === "Tomorrow Fine")!;
    assert(deskPage("harbor-lofts", [{ ...fine, stay: ["Bringing an animal"] }], at).includes("Bringing an animal"));
    // What the guest believed, and right below it what the house says. The gym costs nothing and stays in the fold.
    const card = cardOf(page, "Tomorrow Contact"),
      open = card.split("<details")[0];
    assert(
      /Picked “A spot is included in your reservation”<\/p><blockquote class="says">&ldquo;A spot must be booked in advance/.test(
        open,
      ),
    );
    for (const topic of ["Parking", "Animals", "Arrival and keys"]) assert(open.includes(`>${topic}</h4>`), topic);
    assert(!/gym/i.test(open));
    assert.match(card, /Also missed \(1\)[^]*gym/i);
    assert(!/[Ss]core|decides nothing/.test(page));
  } finally {
    await store.close();
  }
});

test("a minor correction has a visible send action with its topic and pick one press away", async () => {
  const store = new Store();
  await store.init();
  const no: Trip = { parking: "no", pets: "no", visitors: "no", "check-in": "no" };
  try {
    const noise = await guest(store, "Noise", 1, ["noise"], [], no);
    const row = async () => (await store.desk("harbor-lofts"))[0],
      page = async (just = { guest: "", did: "" }) => deskPage("harbor-lofts", [await row()], at, new Date(), just);
    const before = await page(),
      card = cardOf(before, "Noise");
    const saved = await page({ guest: "", did: "audience" });
    assert(saved.includes("Saved. No rule updates are ready to send."));
    assert(cardOf(saved, "Noise").includes("Copy message"));
    assert(card.startsWith('<li class="arrival card"') && card.includes("Good to tell them"));
    assert(card.includes("<details><summary>Also missed (1)</summary>") && card.includes("Quiet hours</h4>"));
    for (const text of ["Copy message", 'value="sent"', "Picked “", "Show message"]) assert(card.includes(text), text);
    await store.mark(noise.id, (await store.latest(noise.id))!.id, "sent", "", (await row()).actions.revision);
    const after = await page({ guest: noise.id, did: "sent" });
    assert(after.includes("Message sent at ") && after.includes("Undo send") && after.includes('value="undo"'));
    assert(/class="did"[^>]*>Marked as sent\.<\/p>/.test(after));
    assert(!cardOf(after, "Noise").includes("data-copy="));
  } finally {
    await store.close();
  }
});

test("the desk sees who didn't say how they come: visible until the day is over", async () => {
  const store = new Store();
  await store.init();
  const no: Trip = { parking: "no", pets: "no", visitors: "no", "check-in": "no" };
  try {
    const silent = await guest(store, "Silent", 10, []);
    await guest(store, "Unsure", 10, [], [], { ...no, "check-in": "unsure" });
    await guest(store, "Car left out", 10, [], [], { pets: "no", visitors: "no", "check-in": "no" });
    await guest(store, "Said no", 10, [], [], no);
    const rows = async (days = 0) => store.desk("harbor-lofts", addDays(today, days)),
      on = async (days: number) => {
        const day = new Date();
        day.setUTCDate(day.getUTCDate() + days);
        return deskPage("harbor-lofts", await rows(days), at, day);
      };
    const early = await on(0),
      eve = await on(9),
      late = await on(11);
    assert(!late.includes("Good to ask them") && late.includes("Nobody needs a message right now"));
    for (const page of [early, eve]) {
      assert(cardOf(page, "Silent").includes("Didn&#39;t say anything about the trip."));
      assert(cardOf(page, "Unsure").includes("Not sure yet about arriving early or late."));
      assert(cardOf(page, "Car left out").includes("Didn&#39;t say anything about coming by car."));
      assert(page.includes("3 guests need a message") && !/Didn|Not sure/.test(cardOf(page, "Said no")));
      for (const name of ["Silent", "Unsure", "Car left out"])
        assert(cardOf(page, name).includes("Good to ask them") && cardOf(page, name).includes('value="sent"'));
    }
    // The message asks exactly what is missing, and the line can be ticked off.
    const { attempt, actions, message, state } = (await rows()).find((r) => r.arrival.id === silent.id)!;
    assert(state === "ask" && !message.includes("undefined"));
    for (const says of [
      "Is one of these true for you?",
      "- Coming by car",
      "- Arriving early or late",
      "/rules/harbor-lofts",
    ])
      assert(message.includes(says), message);
    const unsure = (await rows()).find((r) => r.arrival.guestName === "Unsure")!.message;
    assert(unsure.includes("- Arriving early or late") && !unsure.includes("- Coming by car"), unsure);
    await store.mark(silent.id, attempt!.id, "sent", "", actions.revision);
    assert(cardOf(await on(9), "Silent").includes("Message sent at"));
  } finally {
    await store.close();
  }
});

test("whoever left out the trip and also missed something is asked about it: on the line and in the message, not after arrival", async () => {
  const store = new Store();
  await store.init();
  const no: Trip = { parking: "no", pets: "no", visitors: "no", "check-in": "no" };
  try {
    await guest(store, "Noise, silent", 1, ["noise"]);
    await guest(store, "Noise, unsure", 1, ["noise"], [], { ...no, "check-in": "unsure" });
    await guest(store, "Noise, said no", 1, ["noise"], [], no);
    await guest(store, "Car wrong, silent", 1, ["parking"]);
    await guest(store, "Dog, unsure", 1, [], [], { ...no, pets: "yes", "check-in": "unsure" });
    const rows = async (days = 0) => store.desk("harbor-lofts", addDays(today, days)),
      row = async (name: string) => (await rows()).find((r) => r.arrival.guestName === name)!,
      asks = "Is one of these true for you? Then just reply here:",
      too = "And is one of these true for you? Please tell us that too:";
    const page = deskPage("harbor-lofts", await rows(), at),
      line = (name: string) => cardOf(page, name).split('<div class="do">')[0];
    assert(line("Noise, silent").includes("Didn&#39;t say anything about the trip."));
    assert(line("Noise, unsure").includes("Not sure yet about arriving early or late."));
    assert(!/Didn|Not sure/.test(line("Noise, said no")));
    for (const name of ["Noise, silent", "Noise, unsure", "Noise, said no"])
      assert(cardOf(page, name).includes("Quiet hours</h4>"));

    // One greeting, the rule, then one question.
    const { state, message } = await row("Noise, silent"),
      parts = message.split("\n\n");
    assert.equal(state, "tell");
    assert.equal(message.match(/Hi /g)!.length, 1);
    assert.equal(parts.length, 4);
    assert(parts[1].startsWith("- ") && parts[2].startsWith(`${asks}\n- `), message);
    assert(parts[2].includes("- Coming by car") && !message.includes("If you have a question"), message);
    const unsure = (await row("Noise, unsure")).message;
    assert(unsure.includes(`${asks}\n- Arriving early or late\n\n`), unsure);
    assert(!/true for you/.test((await row("Noise, said no")).message));

    // Where the rules need an answer too, the trip comes second.
    for (const [name, is] of [
      ["Car wrong, silent", "contact"],
      ["Dog, unsure", "quiet"],
    ]) {
      const { state, message } = await row(name);
      assert.equal(state, is);
      const question = message.indexOf("Does all of this work for you? If something doesn't, just tell us here.");
      assert(question >= 0 && question < message.indexOf(too), message);
      assert(message.includes("- Arriving early or late") && !message.includes(asks), message);
    }

    const after = new Date();
    after.setUTCDate(after.getUTCDate() + 2);
    const late = await rows(2);
    assert(late.every((r) => !/true for you/.test(r.message)));
    const later = cardOf(deskPage("harbor-lofts", late, at, after), "Noise, silent");
    assert(later.includes("Quiet hours</h4>") && !later.includes("Didn&#39;t say anything about the trip."));
  } finally {
    await store.close();
  }
});

test('no car, no word about parking; a clear yes and "I need help" bring a guest onto the list', async () => {
  const store = new Store();
  await store.init();
  try {
    const state = async (name: string) => {
      const row = (await store.desk("harbor-lofts")).find((r) => r.arrival.guestName === name)!;
      return [row.state, row.message.includes("$18")];
    };
    await guest(store, "No car", 1, ["parking"], [], { parking: "no", pets: "no", visitors: "no", "check-in": "no" });
    assert.deepEqual(await state("No car"), ["ok", false]);
    await guest(store, "Car", 1, ["parking"], [], { parking: "yes" });
    assert.deepEqual(await state("Car"), ["contact", true]);
    const van = await guest(store, "Tall van", 1, [], [], { parking: "yes" });
    assert.deepEqual(await state("Tall van"), ["quiet", true]);
    assert(
      cardOf(deskPage("harbor-lofts", await store.desk("harbor-lofts"), at), "Tall van").startsWith(
        '<li class="arrival card"',
      ),
    );
    const quiet = (await store.desk("harbor-lofts")).find((r) => r.arrival.guestName === "Tall van")!,
      quietly = (row: typeof quiet) => cardOf(deskPage("harbor-lofts", [row], at), "Tall van");
    assert(
      quietly(quiet).includes("Coming by car") &&
        quietly(quiet).includes("Answered right, but hasn&#39;t said if it works for them.") &&
        quietly(quiet).includes('value="arranged"'),
    );
    const says = quietly({ ...quiet, arrange: "works" });
    assert(says.includes("Answered right and says it works for them.") && says.includes('value="arranged"'));
    const attempt = (await store.latest(van.id))!;
    await store.reply(van.token, attempt.id, "parking", "help");
    const page = deskPage("harbor-lofts", await store.desk("harbor-lofts"), at),
      card = cardOf(page, "Tall van");
    assert(
      card.includes("Asked for help with parking") &&
        card.includes("Knew the rule") &&
        card.includes("You asked for help with parking.") &&
        page.indexOf("<h3>Tall van") < page.indexOf("<h3>Car"),
    );
  } finally {
    await store.close();
  }
});

test("whoever arrives today still gets the quiz link, with the day named; after that day only the rules", async () => {
  const store = new Store();
  await store.init();
  try {
    const arrival = await guest(store, "Today", 0, null),
      [row] = await store.desk("harbor-lofts");
    assert(
      row.message.includes(`/guest/${arrival.token}`) &&
        row.message.includes(`You arrive today, ${shortDay(today, today)}. Please answer `) &&
        !row.message.includes("/rules/"),
      row.message,
    );
    await store.db.query("UPDATE arrivals SET arrival_date=$1 WHERE id=$2", [addDays(today, -1), arrival.id]);
    const [past] = await store.desk("harbor-lofts");
    assert(past.message.includes("/rules/harbor-lofts") && !past.message.includes("/guest/"), past.message);
  } finally {
    await store.close();
  }
});

test("a clear yes to something no question was about reaches the desk by itself, with the rule and a message", async () => {
  const store = new Store();
  await store.init();
  try {
    const quiz = await store.currentQuiz("harbor-lofts");
    assert(!quiz.questions.some((q) => topicsOf(q, config.topics).includes("visitors")), "no question on visitors");
    const row = async (name: string) => (await store.desk("harbor-lofts")).find((r) => r.arrival.guestName === name)!;
    for (const answer of ["no", "unsure"] as const) {
      await guest(store, `Visitors ${answer}`, 1, [], [], {
        parking: "no",
        pets: "no",
        "check-in": "no",
        visitors: answer,
      });
      assert.equal((await row(`Visitors ${answer}`)).state, answer === "no" ? "ok" : "ask");
    }
    const ana = await guest(store, "Ana", 1, [], [], { visitors: "yes" }),
      first = await row("Ana"),
      card = cardOf(deskPage("harbor-lofts", [first], at), "Ana");
    const rule =
      "Visitors are welcome between 9:00 AM and 10:00 PM. Anyone staying past 10:00 PM counts as a guest and must be registered at the front desk with an ID.";
    assert(
      first.state === "contact" &&
        first.message.includes("- Expecting visitors: ") &&
        first.message.includes(rule) &&
        first.message.includes("Does all of this work for you? If something doesn't, just tell us here."),
      first.message,
    );
    assert(
      card.includes("Arrange before arrival") &&
        card.includes("Visitors</h4>") &&
        card.includes("We didn&#39;t ask them about this") &&
        card.includes(h(rule)) &&
        card.includes("data-copy="),
    );
    // Saying that it works is no arrangement: nobody has checked it. The desk closes the line.
    const attempt = (await store.latest(ana.id))!;
    await store.reply(ana.token, attempt.id, "visitors", "works");
    const works = await row("Ana");
    assert(
      works.state === "contact" && works.message.includes(rule) && !works.message.includes("arranged"),
      works.message,
    );
    await store.reply(ana.token, attempt.id, "visitors", "help");
    assert.equal((await row("Ana")).message.split(rule).length, 2);
    await store.mark(ana.id, attempt.id, "arranged", "", (await row("Ana")).actions.revision);
    assert((await row("Ana")).actions.settledAt);
    // Somebody asks for help with one thing and nobody asked about the other: what they asked for stands first.
    for (const [name, topic, order] of [
      ["Help parking", "parking", ["Parking", "Visitors"]],
      ["Help visitors", "visitors", ["Visitors", "Parking"]],
    ] as const) {
      const both = await guest(store, name, 1, ["parking"], [], { parking: "yes", visitors: "yes" });
      await store.reply(both.token, (await store.latest(both.id))!.id, topic, "help");
      const card = cardOf(deskPage("harbor-lofts", [await row(name)], at), name);
      assert(
        card.indexOf(`${order[0]}</h4>`) > 0 && card.indexOf(`${order[0]}</h4>`) < card.indexOf(`${order[1]}</h4>`),
        name,
      );
    }
    // Sent without one answer, but with the yes: the message says that too.
    const blank = await store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Blank",
        arrivalDate: addDays(today, 1),
      }),
      open = await store.start(blank.token),
      saved = await store.saveStay(blank.token, open.id, 0, { visitors: "yes" });
    await store.submit(blank.token, open.id, saved.revision, true);
    assert(
      (await row("Blank")).message.includes(rule) &&
        cardOf(deskPage("harbor-lofts", [await row("Blank")], at), "Blank").includes("Visitors</h4>"),
    );
  } finally {
    await store.close();
  }
});

test("a sample guest who asks for help comes back as new too, and marks from another day no longer count", async () => {
  const store = new Store();
  await store.init();
  try {
    const van = await guest(store, "Sample van", 1, ["parking"], [], { parking: "yes" }),
      attempt = (await store.latest(van.id))!,
      row = async () => (await store.desk("harbor-lofts"))[0];
    await store.db.query("UPDATE arrivals SET is_demo=true WHERE id=$1", [van.id]);
    await store.mark(van.id, attempt.id, "arranged", "", 0);
    await store.reply(van.token, attempt.id, "parking", "help");
    const again = await row();
    assert(again.actions.outcome === "reopened" && deskPage("harbor-lofts", [again], at).includes("<mark>New</mark>"));
    await store.mark(van.id, attempt.id, "arranged", "", again.actions.revision);
    await store.db.query("UPDATE desk_actions SET settled_at=settled_at-interval '3 days' WHERE arrival_id=$1", [
      van.id,
    ]);
    const later = await row();
    assert.deepEqual([later.actions.settledAt, later.actions.outcome], [null, ""]);
  } finally {
    await store.close();
  }
});

test("asking for help opens a closed line again and beats a button pressed at the same time; twice is once; the answers stay", async () => {
  const store = new Store();
  await store.init();
  try {
    const van = await guest(store, "Tall van", 1, ["parking"], [], { parking: "yes" }),
      attempt = (await store.latest(van.id))!,
      row = async () => (await store.desk("harbor-lofts"))[0];
    await store.mark(van.id, attempt.id, "arranged", "", 0);
    assert.equal((await row()).actions.outcome, "arranged");
    await store.reply(van.token, attempt.id, "parking", "help");
    const first = await row();
    assert(
      first.actions.settledAt === null &&
        first.actions.outcome === "reopened" &&
        first.help.includes("parking") &&
        deskPage("harbor-lofts", [first], at).includes("<mark>New</mark>"),
    );
    await store.reply(van.token, attempt.id, "parking", "help");
    assert.equal((await row()).actions.revision, first.actions.revision);
    await assert.rejects(() => store.mark(van.id, attempt.id, "not_about", "", 1), /has changed/);
    await store.reply(van.token, attempt.id, "parking", "works");
    const works = await row();
    assert(
      works.state === "contact" &&
        works.issues[0].works &&
        deskPage("harbor-lofts", [works], at).includes("Says it works for them."),
      "saying it works is no booking",
    );
    assert.deepEqual(await store.attempt(van.token, attempt.id), attempt);
    for (const [topic, said] of [
      ["pets", "help"],
      ["", "works"],
      ["parking", "yes"],
      [null, "help"],
    ])
      await assert.rejects(() => store.reply(van.token, attempt.id, topic, said), /Use a topic/);
    const draft = await store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Draft",
        arrivalDate: addDays(today, 1),
      }),
      open = await store.start(draft.token);
    await assert.rejects(() => store.reply(draft.token, open.id, "", "help"), /Send your answers first/);
    await assert.rejects(
      () => store.saveStay(van.token, attempt.id, attempt.revision, { parking: "no" }),
      /already been sent/,
    );
    for (const stay of [{ gym: "yes" }, { pets: "more" }, { parking: "maybe" }, []])
      await assert.rejects(() => store.saveStay(draft.token, open.id, 0, stay), /Use/);
  } finally {
    await store.close();
  }
});

test("a marked guest has feedback and Undo without a duplicate draft", async () => {
  const store = new Store();
  await store.init();
  try {
    const arrival = await guest(store, "Marked Guest", 1, ["parking", "animals", "gym"]);
    await guest(store, "Second", 1, ["parking"]);
    const row = async () => (await store.desk("harbor-lofts")).find((r) => r.arrival.id === arrival.id)!,
      render = async (did = "") =>
        deskPage("harbor-lofts", await store.desk("harbor-lofts"), at, new Date(), { guest: did && arrival.id, did });
    for (const [action, words, revision] of [
      ["sent", "Marked as sent.", 0],
      ["arranged", "Marked as arranged.", 1],
      ["undo", "Undone.", 2],
      ["not_about", "Marked as nothing to arrange.", 3],
    ] as const) {
      await store.mark(arrival.id, (await row()).attempt!.id, action, "", revision);
      // The same press again on a bad connection finds it done.
      await store.mark(arrival.id, (await row()).attempt!.id, action, "", revision);
      assert.equal((await row()).actions.revision, revision + 1);
      const page = await render(action),
        card = cardOf(page, "Marked Guest");
      assert(
        card.includes(words) &&
          card.includes("Message sent at") &&
          !card.includes("Copy message") &&
          !card.includes("<textarea") &&
          card.includes('value="undo"'),
        action,
      );
    }
    assert(
      !(await render("arranged")).includes('class="did"') && !(await render("toString")).includes('class="did"'),
      "the address stays in the browser and must not claim an old state",
    );
  } finally {
    await store.close();
  }
});

test("marks on a sample guest count on the day they were made", async () => {
  let now = new Date("2026-12-29T17:00:00Z");
  const store = new Store("memory://", undefined, () => now);
  await store.init();
  try {
    const arrival = await store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Sample",
        arrivalDate: "2026-12-30",
      }),
      attempt = await store.start(arrival.token);
    await store.submit(arrival.token, attempt.id, 0, true);
    await store.db.query("UPDATE arrivals SET is_demo=true WHERE id=$1", [arrival.id]);
    await store.db.query(
      `INSERT INTO desk_actions(arrival_id,context,settled_at,outcome,revision) VALUES ($1,$2,'2026-12-29T17:00:00Z','arranged',1)`,
      [arrival.id, attempt.id],
    );
    const row = async () => (await store.desk("harbor-lofts"))[0];
    assert(
      (await row()).actions.settledAt &&
        deskPage("harbor-lofts", [await row()], at, now).includes("<small>Sample</small>"),
    );
    now = new Date("2026-12-30T17:00:00Z");
    assert.equal((await row()).actions.settledAt, null);
    assert.equal((await row()).actions.revision, 1);
  } finally {
    await store.close();
  }
});

test("an unasked rule changes at the desk without losing the first message or claiming old advice still applies", async () => {
  const store = new Store();
  await store.init();
  try {
    await guest(store, "One", 0, ["parking", "noise"]);
    await guest(store, "Two", 1, null);
    await guest(store, "Three", 1, []);
    await store.desk("harbor-lofts");
    store.source = (id) => readRules(id).replace("never in the chute.", "and never in the chute.");
    const {
      reviews: [edit],
    } = await store.deskWithReviews("harbor-lofts");
    assert(edit.pending);
    await store.setAudience("harbor-lofts", edit.pageHash, edit.id, false, "everybody", edit.revision);
    const { rows: after, reviews } = await store.deskWithReviews("harbor-lofts"),
      page = deskPage("harbor-lofts", after, at, undefined, undefined, reviews);
    assert(
      after[0].message.includes("A spot must be booked") &&
        after[0].message.includes("Does all of this work for you? If something doesn't, just tell us here."),
    );
    assert(page.includes("See what changed") && page.includes("Copy message"));
    assert.equal(page.split('<section class="rule-updates"').length - 1, 1);
    assert(
      !page.includes("What these guests were told still applies.") &&
        after[0].updates!.changes.some((change) => change.after.includes("and never in the chute")),
    );
    // The quiz is paused for whoever hasn't started, so the desk offers the rules and not a link that leads nowhere.
    assert(page.includes("New guests get the house rules until there are new questions."));
    const two = after.find((r) => r.arrival.guestName === "Two")!.message;
    assert(two.includes("/rules/harbor-lofts\n") && !two.includes("/guest/"));
  } finally {
    await store.close();
  }
});

test("changed rules carry before and now, while ordinary arrangements keep their own controls", async () => {
  const store = new Store();
  await store.init();
  try {
    await guest(store, "Van", 1, ["parking"]);
    await guest(store, "Early", 1, ["early-check-in"]);
    await guest(store, "Knew it", 1, []);
    await guest(store, "No car", 1, [], [], { parking: "no", "check-in": "no" });
    store.source = (id) =>
      readRules(id)
        .replace("taller than **2.0 m**", "taller than **1.8 m**")
        .replace("Early check-in is possible only if", "Early check-in costs $20 and is possible only if");
    const edits = await store.deskWithReviews("harbor-lofts");
    assert.equal(edits.reviews.filter((edit) => edit.pending).length, 2);
    for (const edit of edits.reviews) {
      await store.setAudience(
        "harbor-lofts",
        edit.pageHash,
        edit.id,
        false,
        edit.after.includes("1.8 m") ? "parking" : "everybody",
        edit.revision,
      );
    }
    const { rows, reviews } = await store.deskWithReviews("harbor-lofts"),
      row = (name: string) => rows.find((r) => r.arrival.guestName === name)!,
      page = deskPage("harbor-lofts", rows, at, undefined, undefined, reviews);
    assert(!row("No car").message.includes("1.8 m"));
    // One of two sentences still stands: it goes into the message, the other doesn't.
    assert(
      row("Van").message.includes("A spot must be booked in advance") &&
        row("Van").message.includes("Before:") &&
        row("Van").message.includes("1.8 m"),
    );
    assert(
      !cardOf(page, "Van").includes("leaves out what has changed") &&
        row("Van").updates!.changes.some((change) => change.before.includes("2.0 m")) &&
        cardOf(page, "Van").includes("Update not sent yet"),
    );
    // A changed rule still leaves the arrangement controls in reach.
    assert(row("Early").message.includes("Early check-in costs $20"));
    const early = cardOf(page, "Early");
    assert(
      early.includes("Update not sent yet") &&
        early.includes('value="arranged"') &&
        !early.includes("write to the guest yourself"),
    );
    // Somebody who answered right was told the old sentence too.
    assert.notEqual(row("Knew it").state, "contact");
    assert(
      cardOf(page, "Knew it").includes("Update not sent yet") &&
        !cardOf(page, "Knew it").includes("leaves out what has changed"),
    );
  } finally {
    await store.close();
  }
});

test("a rules page that cannot be read keeps the desk, names its last read, and is never called changed", async () => {
  let now = new Date("2026-12-29T14:00:00Z");
  const store = new Store("memory://", undefined, () => now);
  await store.init();
  try {
    const arrival = await store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Van",
        arrivalDate: "2026-12-30",
      }),
      attempt = await store.start(arrival.token);
    await store.submit(arrival.token, attempt.id, 0, true);
    const before = await store.desk("harbor-lofts");
    store.source = () => {
      throw new Error("down");
    };
    now = new Date("2026-12-29T14:05:00Z");
    await store.desk("harbor-lofts");
    now = new Date("2026-12-29T15:00:00Z");
    const rows = await store.desk("harbor-lofts"),
      page = deskPage("harbor-lofts", rows, "http://127.0.0.1:8813", now);
    assert.equal(rows[0].message, before[0].message);
    assert(page.includes("1 guest needs a message") && page.includes("Copy message"));
    assert(page.includes("Check before sending. Last read Tue, Dec 29, 9:00 AM."));
    assert(!/rules have changed|told them about has changed/.test(page));
    const guest = resultPage(
      arrival,
      await store.attempt(arrival.token, attempt.id),
      rows[0].quiz!,
      { rulesText: (await store.rules("harbor-lofts")).text },
      false,
      now,
    );
    assert(!/ha(s|ve) changed/.test(guest) && guest.includes("What you missed"));
    // The questions still fit the page we last read, so a new guest can start.
    const next = await store.createArrival({ buildingId: "harbor-lofts", guestName: "New", arrivalDate: "2026-12-30" });
    assert(await store.start(next.token));
    store.source = readRules;
    assert(
      !deskPage("harbor-lofts", await store.desk("harbor-lofts"), "http://127.0.0.1:8813", now).includes(
        "load the house rules since",
      ),
    );
  } finally {
    await store.close();
  }
});

test("half past midnight in the house: yesterday stays on the page, open guests first, open messages stay in sight all week", async () => {
  let now = new Date("2026-12-29T17:00:00Z");
  const store = new Store("memory://", undefined, () => now);
  await store.init();
  try {
    const book = async (guestName: string, arrivalDate: string, take: boolean) => {
      const arrival = await store.createArrival({ buildingId: "harbor-lofts", guestName, arrivalDate });
      if (take) {
        const attempt = await store.start(arrival.token),
          last = (await store.quiz(attempt.quizId)).questions.find((q) => !q.beforeArrival)!;
        await store.save(arrival.token, attempt.id, 0, {
          [last.id]: { optionIds: last.correctOptionIds, unsure: false },
        });
        await store.submit(arrival.token, attempt.id, 1, true);
      }
    };
    await book("Late No Quiz", "2026-12-29", false);
    await book("Late Van", "2026-12-29", true);
    await book("Due Today", "2026-12-30", true);
    const render = async () => deskPage("harbor-lofts", await store.desk("harbor-lofts"), "http://127.0.0.1:8813", now);
    now = new Date("2026-12-30T04:30:00Z");
    assert(!(await render()).includes("Arrived in the last"), "it is still 11:30 PM in New York");
    now = new Date("2026-12-30T05:30:00Z");
    const page = await render();
    const at = ["<h2>Today", ">Due Today<", "<h2>Arrived in the last 7 days (2)"].map((text) => page.indexOf(text));
    assert(at.every((i) => i > 0));
    assert.deepEqual(
      at,
      at.toSorted((a, b) => a - b),
    );
    for (const name of ["Late Van", "Late No Quiz"]) {
      assert(page.indexOf(">" + name + "<") > at[2]);
      assert(cardOf(page, name).includes('value="sent"'));
    }
    assert(page.includes("3 guests need a message") && page.includes("Check before sending."));
    assert(
      (await store.desk("harbor-lofts"))
        .find((r) => r.arrival.guestName === "Late Van")!
        .message.includes("We'd like to sort this out with you."),
    );
    now = new Date("2027-01-02T17:00:00Z");
    const later = await render();
    assert(later.includes("<h2>Arrived in the last 7 days (3)</h2>") && later.includes(">Late Van<"));
    now = new Date("2027-01-20T17:00:00Z");
    assert(!(await render()).includes("Late Van"));
  } finally {
    await store.close();
  }
});

test("equal numbers on the manager page: the wrong belief comes before the gap", async () => {
  const store = new Store();
  await store.init();
  try {
    await guest(store, "One", 0, ["noise"], ["gym"]);
    const report = await store.manager("harbor-lofts");
    assert.deepEqual(
      report.rules.slice(0, 2).map((r) => [r.didntKnow, r.wrong]),
      [
        [1, 1],
        [1, 0],
      ],
    );
    const page = managerPage("harbor-lofts", report);
    assert(
      page.includes("1 of 1 guest answered the questions") &&
        page.includes("Only 1 guest has answered so far.") &&
        /<strong>1 of 1<\/strong>.*guest missed it/.test(page),
    );
  } finally {
    await store.close();
  }
});

test("the year appears as soon as it is not the current one", () => {
  assert.equal(shortDay("2026-12-31", "2026-12-29"), "Thu, Dec 31");
  assert.equal(shortDay("2027-01-01", "2026-12-29"), "Fri, Jan 1, 2027");
});

test("two wrong beliefs under one topic never repeat a rule: the second one shows only what is new", async () => {
  // The recorded sets with the rules they were written from, whatever the rules files say today.
  const recorded = JSON.parse(readFileSync("fixtures/checked-live.json", "utf8")) as Quiz[],
    store = new RuntimeStore("memory://", (id) => recorded.find((q) => q.buildingId === id)!.rulesText);
  await store.init({ loadCheckedQuizzes: async () => recorded });
  try {
    await installSamples(store);
    const rows = [...(await store.desk("harbor-lofts")), ...(await store.desk("pine-court"))];
    for (const row of rows)
      for (const topic of cardOf(deskPage(row.arrival.buildingId, [row], at), row.arrival.guestName)
        .split("<h4>")
        .slice(1)) {
        const says = topic.split("</ul>")[0].match(/<blockquote class="says">.*?<\/blockquote>/g) ?? [];
        assert.equal(new Set(says).size, says.length, row.arrival.guestName);
      }
  } finally {
    await store.close();
  }
});

test("good to tell them can be ticked off and undone; both requests of a guest are visible", async () => {
  const store = new Store();
  await store.init();
  try {
    const noise = await guest(store, "Noise", 1, ["noise"], [], { parking: "yes" }),
      attempt = (await store.latest(noise.id))!,
      row = async () => (await store.desk("harbor-lofts"))[0],
      card = async () => cardOf(deskPage("harbor-lofts", [await row()], at), "Noise");
    assert.equal((await row()).state, "tell");
    assert((await card()).includes('value="sent"') && (await card()).includes("Also missed (1)"));
    await store.mark(noise.id, attempt.id, "sent", "", (await row()).actions.revision);
    assert((await card()).includes("Message sent at") && (await card()).includes('value="undo"'));
    await store.reply(noise.token, attempt.id, "", "help");
    assert((await card()).includes("Would like to hear from you") && !(await card()).includes("Asked for help"));
    await store.reply(noise.token, attempt.id, "parking", "help");
    assert((await card()).includes("Asked for help with parking, and would like to hear from you"));
  } finally {
    await store.close();
  }
});

test("who brings something to arrange and only has to be told something else stays in sight on every day, with Arranged", async () => {
  const store = new Store();
  await store.init();
  try {
    await guest(store, "Car and noise", 5, ["noise"], [], { parking: "yes" });
    const row = async () => (await store.desk("harbor-lofts"))[0];
    assert.equal((await row()).state, "tell");
    const page = deskPage("harbor-lofts", [await row()], at),
      card = cardOf(page, "Car and noise");
    assert(
      !page.includes("Good to tell them (1)") && card.includes('value="arranged"') && card.includes("Coming by car"),
    );
    await store.mark(
      (await row()).arrival.id,
      (await row()).attempt!.id,
      "arranged",
      "",
      (await row()).actions.revision,
    );
    assert(cardOf(deskPage("harbor-lofts", [await row()], at), "Car and noise").includes("Arranged at"));
  } finally {
    await store.close();
  }
});

test("a yes the rules page answers only under a heading reaches the desk with the way to that heading", async () => {
  const store = new Store();
  await store.init();
  try {
    await guest(store, "Ana", 1, [], [], { visitors: "yes" });
    const row = async (page: string) => {
      store.source = () => page;
      return (await store.desk("harbor-lofts"))[0];
    };
    const headed = await row(
        "# House rules\n\n## Quiet\n\nQuiet from 10 PM.\n\n## Smoking and visitors\n\nUntil 10 PM, please.\n",
      ),
      card = cardOf(deskPage("harbor-lofts", [headed], at), "Ana");
    assert(
      headed.state === "contact" &&
        headed.message.includes(
          "- Expecting visitors: please read what the house rules say about it: /rules/harbor-lofts#part-3",
        ),
      headed.message,
    );
    assert(
      card.includes("We didn&#39;t ask them about this") &&
        card.includes('href="/rules/harbor-lofts?from=desk#part-3"') &&
        headed.message.includes("/rules/harbor-lofts#part-3"),
    );
    // A page that no longer says anything about visitors leaves nothing to arrange.
    assert.deepEqual((await row("# House rules\n\n## Quiet\n\nQuiet from 10 PM.\n")).unasked, []);
  } finally {
    await store.close();
  }
});

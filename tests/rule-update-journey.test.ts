import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { Store } from "../src/store.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { config } from "../src/config.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { handler } from "../src/http.ts";
import { migrate } from "../src/migrate.ts";
import { pendingUpdates } from "../src/updates-view.ts";
import { deskPage } from "../src/desk-view.ts";
import { sourceHash } from "../src/rules.ts";
import type { Arrival } from "../src/model.ts";
import { chooseReview, reviewPending } from "./desk-fixture.ts";

const originals = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));
async function completed(store: Store, name: string, car = true, animal = false) {
  const arrival = await store.createArrival({
    buildingId: "harbor-lofts",
    guestName: name,
    arrivalDate: addDays(dayInZone("America/Bogota", store.now()), 1),
  });
  let attempt = await store.start(arrival.token);
  attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, {
    parking: car ? "yes" : "no",
    pets: animal ? "yes" : "no",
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
  return arrival;
}
function form(page: string, path: string, contains: (body: string) => boolean) {
  const found = [...page.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].find(
    (m) => m[1] === path && contains(m[2]),
  );
  assert(found, `missing form ${path}`);
  const data = new URLSearchParams();
  for (const input of found[2].matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"[^>]*>/g))
    data.set(input[1], input[2]);
  const button = found[2].match(/<button\b[^>]*name="state"[^>]*value="([^"]+)"/);
  if (button) data.set("state", button[1]);
  return data;
}

test("a Sunday sentence does not deliver a skipped weekday sentence inside its wording", async () => {
  let page = originals["harbor-lofts"];
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]));
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await completed(store, "Tali", false),
      row = async () => (await store.desk("harbor-lofts")).find((row) => row.arrival.id === arrival.id)!,
      send = async () => {
        const shown = await row();
        await store.mark(arrival.id, shown.attempt!.id, "sent", "", shown.actions.revision, shown.updates!.copy);
      };
    page += "\n\n## Café\n\n- The café opens at 7 AM.\n- On Sundays, the café opens at 9 AM.\n";
    await reviewPending(store, "harbor-lofts");
    await send();
    page = page.replace("opens at 7 AM", "opens at 8 AM").replace("opens at 9 AM", "opens at 8 AM");
    let shown = await row();
    const weekday = shown.updates!.changes.find((change) => change.unit.before === "the café opens at 7 am")!;
    assert(weekday);
    await chooseReview(store, "harbor-lofts", shown.updates!.pageHash, weekday.id, false, "nobody");
    shown = await row();
    assert.equal(pendingUpdates(shown).length, 1);
    assert.match(shown.message, /Now: On Sundays, the café opens at 8 AM\./);
    assert(shown.updates!.copy.leftOut!.some((change) => change.before === weekday.unit.before));
    await send();
    await chooseReview(store, "harbor-lofts", shown.updates!.pageHash, weekday.id, true);
    shown = await row();
    assert.equal(pendingUpdates(shown).length, 1, "the unsent weekday change returns after Undo");
    await chooseReview(store, "harbor-lofts", shown.updates!.pageHash, weekday.id, false, "everybody");
    assert.equal(pendingUpdates(await row()).length, 1);
    page = page.replace("- The café opens at 8 AM.", "- The café opens at 10 AM.");
    shown = await row();
    assert.equal(pendingUpdates(shown).length, 1);
    assert.match(shown.message, /Before: The café opens at 7 AM\./);
    assert.match(shown.message, /Now: The café opens at 10 AM\./);
  } finally {
    await store.close();
  }
});

test("a skipped fee quoted in today's whole paragraph counts as delivered and gets its later correction", async () => {
  let page = originals["pine-court"],
    tick = 0;
  const zero = Date.now(),
    now = () => new Date(zero + tick++),
    store = new Store("memory://", (id) => (id === "pine-court" ? page : originals[id]), now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await store.createArrival({
        buildingId: "pine-court",
        guestName: "Nia",
        arrivalDate: addDays(dayInZone("America/Bogota", now()), 1),
      }),
      row = async () => (await store.desk("pine-court")).find((row) => row.arrival.id === arrival.id)!,
      send = async () => {
        const shown = await row();
        await store.mark(arrival.id, null, "sent", "", shown.actions.revision, shown.updates!.copy);
      };
    await send();
    page = page.replace("**$60**", "**$75**");
    let shown = await row();
    const fee = shown.updates!.changes.find((change) => change.after.includes("$75"))!;
    await chooseReview(store, "pine-court", shown.updates!.pageHash, fee.id, false, "nobody");
    page = page
      .replace("10:00 AM", "11:00 AM")
      .replace("Check-out is at **11:00 AM**.", "Check-out is at **11:00 AM**. Ask the concierge for a receipt.");
    await reviewPending(store, "pine-court");
    shown = await row();
    assert(shown.message.includes("$75"), shown.message);
    assert(
      shown.updates!.changes.some((change) => !change.suppressed && change.after.includes("$75")),
      "today's quote really carries the fee",
    );
    await send();
    page = page.replace("**$75**", "**$60**");
    shown = await row();
    const correction = pendingUpdates(shown).find(
      (change) => change.before.includes("$75") && change.after.includes("$60"),
    );
    assert(correction, JSON.stringify(shown.updates));
    assert(shown.message.includes("$60"));
    await chooseReview(store, "pine-court", shown.updates!.pageHash, correction.id, false, "everybody");
    assert.equal(pendingUpdates(await row()).length, 1);
  } finally {
    await store.close();
  }
});

test("one change for forty guests, semantic undo and a real stale-copy form keep the right advice", async () => {
  let page = originals["harbor-lofts"];
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]));
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  const server = createServer((req, res) => serve(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    serve = handler(store, base);
  const get = async () => (await fetch(base + "/desk?building=harbor-lofts")).text();
  const post = async (path: string, data: URLSearchParams) => {
    const response = await fetch(base + path, {
      method: "POST",
      redirect: "manual",
      headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
      body: data,
    });
    assert.equal(response.status, 303, await response.text());
    return response.headers.get("location")!;
  };
  try {
    const guests: Arrival[] = [];
    for (let i = 0; i < 40; i++) guests.push(await completed(store, `Guest ${i}`, true, i === 0));
    for (const row of await store.desk("harbor-lofts"))
      await store.mark(row.arrival.id, row.attempt!.id, "sent", "", row.actions.revision, row.updates!.copy);
    const noCar = await completed(store, "No car", false);
    await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Link only",
      arrivalDate: addDays(dayInZone("America/Bogota", store.now()), 1),
    });
    page =
      page.replace("costs **$18 per night**", "costs **$25 per night**") +
      "\n## Animals\nAnimals must have their papers checked.\n";
    await reviewPending(store, "harbor-lofts", "pets");
    let desk = await get();
    const noCarRow = (await store.desk("harbor-lofts")).find((row) => row.arrival.id === noCar.id)!;
    assert.equal(pendingUpdates(noCarRow).length, 0, JSON.stringify(noCarRow.updates!.changes));
    assert.equal((desk.match(/class="rule-change"/g) ?? []).length, 2);
    for (const guest of guests) {
      const sendForm = form(
        desk,
        "/desk/actions",
        (body) => body.includes(`value="${guest.id}"`) && body.includes('value="sent"'),
      );
      assert.equal(sendForm.get("arrivalId"), guest.id);
    }
    assert(desk.includes("Link only"));
    assert(!pendingUpdates((await store.desk("harbor-lofts")).find((r) => r.arrival.id === noCar.id)!).length);
    const mark = form(desk, "/desk/audience", (body) => body.includes('value="unchanged"'));
    mark.set("state", "unchanged");
    const changedAudience = await post("/desk/audience", mark);
    desk = await (await fetch(base + changedAudience)).text();
    assert(desk.includes("Nothing changed for guests") && desk.includes('value="undo-unchanged"'));
    await post(
      "/desk/audience",
      form(desk, "/desk/audience", (body) => body.includes('value="undo-unchanged"')),
    );
    desk = await get();
    await reviewPending(store, "harbor-lofts", "parking");
    desk = await get();
    const old = form(
      desk,
      "/desk/actions",
      (body) => body.includes(`value="${guests[1].id}"`) && body.includes('value="sent"'),
    );
    const copiedHash = old.get("pageHash")!;
    const copiedPage = (
      await store.db.query<{ body: string }>("SELECT body FROM rule_pages WHERE building_id=$1 AND hash=$2", [
        "harbor-lofts",
        copiedHash,
      ])
    ).rows[0].body;
    assert(copiedPage.includes("$25"));
    page = page.replace("costs **$25 per night**", "costs **$30 per night**");
    const newer = form(
      await get(),
      "/desk/actions",
      (body) => body.includes(`value="${guests[1].id}"`) && body.includes('value="sent"'),
    );
    await post("/desk/actions", newer);
    await post("/desk/actions", old);
    const row = (await store.desk("harbor-lofts")).find((r) => r.arrival.id === guests[1].id)!;
    assert.equal(row.updates!.history[0].pageHash, copiedHash);
    assert(row.message.includes("$30") && pendingUpdates(row).length === 1);
    desk = await get();
    assert(!desk.includes("Message history") && desk.includes("$25"));
    const guestPage = await (await fetch(base + `/guest/${guests[0].token}`)).text();
    assert(guestPage.includes("House rule updates") && guestPage.includes("Animals must have their papers checked"));
    assert(!guestPage.includes("The rules on this page are still the same"));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

test("upgrade an old database with a real sent mark without inventing its text or losing it", async () => {
  const db = new PGlite("memory://");
  await db.exec(
    "CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  const old = readdirSync("migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name) && Number(name.split("_")[0]) < 40)
    .sort((a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]));
  for (const file of old) {
    const sql = readFileSync(`migrations/${file}`, "utf8");
    await db.exec(sql);
    await db.query("INSERT INTO schema_migrations(version,checksum) VALUES ($1,$2)", [
      file,
      createHash("sha256").update(sql).digest("hex"),
    ]);
  }
  let page = originals["harbor-lofts"];
  const store = new Store(db, (id) => (id === "harbor-lofts" ? page : originals[id]));
  const currentReader = store.rules;
  // The pre-upgrade app read its file; the editor tables do not exist in this old-schema fixture yet.
  store.rules = async (id) => ({
    text: originals[id],
    hash: sourceHash(originals[id]),
    cached: false,
    recordedAt: null,
    confirmed: true,
  });
  // Write the old fixture with its old schema; current init also seeds reader decisions,
  // whose column deliberately doesn't exist until the upgrade below.
  for (const quiz of checkedRecordings((id) => originals[id])) {
    await db.query("INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4)", [
      quiz.id,
      quiz.buildingId,
      quiz.rulesHash,
      JSON.stringify(quiz),
    ]);
    await db.query("INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2)", [quiz.buildingId, quiz.id]);
  }
  try {
    const arrival = await completed(store, "Before the upgrade"),
      attempt = (await store.latest(arrival.id))!;
    const sent = store.now().toISOString();
    await db.query(
      "INSERT INTO desk_actions(arrival_id,context,message_sent_at,sent_by,settled_at,settled_by) VALUES ($1,$2,$3,'AB',$3,'EF')",
      [arrival.id, attempt.id, sent],
    );
    await migrate(db);
    store.rules = currentReader;
    await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
    let row = (await store.desk("harbor-lofts")).find((r) => r.arrival.id === arrival.id)!;
    assert.equal(Date.parse(row.actions.messageSentAt!), Date.parse(sent));
    assert.equal(row.updates!.history.length, 2);
    assert(!Object.hasOwn(row.updates!.history[0], "body"));
    assert.equal(row.updates!.history[0].pageHash, null);
    assert.equal(row.updates!.baselineHash, sourceHash(originals["harbor-lofts"]));
    assert.equal(Date.parse(row.actions.settledAt!), Date.parse(sent));
    assert(deskPage("harbor-lofts", [row], "", store.now()).includes('value="undo"'));
    page = page.replace("costs **$18 per night**", "costs **$25 per night**");
    row = (await store.desk("harbor-lofts")).find((r) => r.arrival.id === arrival.id)!;
    assert.equal(pendingUpdates(row).length, 1);
    await store.mark(arrival.id, attempt.id, "sent", "CD", row.actions.revision, row.updates!.copy);
    row = (await store.desk("harbor-lofts")).find((r) => r.arrival.id === arrival.id)!;
    await store.mark(arrival.id, attempt.id, "undo", "", row.actions.revision);
    row = (await store.desk("harbor-lofts")).find((r) => r.arrival.id === arrival.id)!;
    assert.equal(Date.parse(row.actions.messageSentAt!), Date.parse(sent));
    assert.equal(pendingUpdates(row).length, 1);
    assert.equal(row.updates!.history.filter((entry) => !entry.undoneAt).length, 2);
    assert.equal(Date.parse(row.actions.settledAt!), Date.parse(sent));
  } finally {
    await store.close();
  }
});

test("an invitation copied before the quiz finished is recorded without replacing the quiz's rules evidence", async () => {
  const store = new Store("memory://", (id) => originals[id]);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "An old invitation",
      arrivalDate: dayInZone("America/Bogota", store.now()),
    });
    const copy = (await store.desk("harbor-lofts"))[0];
    const attempt = await store.start(arrival.token);
    await store.submit(arrival.token, attempt.id, attempt.revision, true);
    await store.mark(arrival.id, null, "sent", "", copy.actions.revision, copy.updates!.copy);
    const row = (await store.desk("harbor-lofts"))[0];
    assert.equal(row.updates!.history.length, 1);
    assert.equal(row.updates!.history[0].kind, "invite");
    assert.equal(row.updates!.history[0].pageHash, sourceHash(originals["harbor-lofts"]));
    assert.equal(row.updates!.baselineHash, sourceHash(originals["harbor-lofts"]));
  } finally {
    await store.close();
  }
});

test("after submission Undo skips invitations, including one marked after a real message", async () => {
  const store = new Store("memory://", (id) => originals[id]);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "An invitation",
      arrivalDate: dayInZone("America/Bogota", store.now()),
    });
    let row = (await store.desk("harbor-lofts"))[0];
    await store.mark(arrival.id, null, "sent", "", row.actions.revision, row.updates!.copy);
    row = (await store.desk("harbor-lofts"))[0];
    assert(deskPage("harbor-lofts", [row], "", store.now()).includes('value="undo"'));
    const invitation = row;
    const attempt = await store.start(arrival.token);
    await store.submit(arrival.token, attempt.id, attempt.revision, true);
    row = (await store.desk("harbor-lofts"))[0];
    assert(!deskPage("harbor-lofts", [row], "", store.now()).includes('value="undo"'));
    await store.mark(arrival.id, attempt.id, "sent", "", row.actions.revision, row.updates!.copy);
    await store.mark(arrival.id, null, "sent", "", invitation.actions.revision, invitation.updates!.copy);
    row = (await store.desk("harbor-lofts"))[0];
    await store.mark(arrival.id, attempt.id, "undo", "", row.actions.revision);
    row = (await store.desk("harbor-lofts"))[0];
    assert(row.updates!.history.find((mark) => mark.kind === "message")!.undoneAt);
    assert(row.updates!.history.filter((mark) => mark.kind === "invite").every((mark) => !mark.undoneAt));
    assert(!deskPage("harbor-lofts", [row], "", store.now()).includes('value="undo"'));
  } finally {
    await store.close();
  }
});

test("a quiet driver can undo the final correction after an older copied price was recorded", async () => {
  let page = originals["harbor-lofts"];
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]));
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await completed(store, "Gus");
    page = page.replace("costs **$18 per night**", "costs **$25 per night**");
    let row = (await store.desk("harbor-lofts"))[0];
    const oldCopy = row.updates!.copy;
    page = originals["harbor-lofts"];
    await store.mark(arrival.id, row.attempt!.id, "sent", "", row.actions.revision, oldCopy);
    row = (await store.desk("harbor-lofts"))[0];
    assert.equal(pendingUpdates(row).length, 1);
    assert.equal(row.state, "quiet");
    assert(deskPage("harbor-lofts", [row], "", store.now()).includes('value="undo"'));
    await store.mark(arrival.id, row.attempt!.id, "sent", "", row.actions.revision, row.updates!.copy);
    row = (await store.desk("harbor-lofts"))[0];
    assert.equal(pendingUpdates(row).length, 0);
    assert(deskPage("harbor-lofts", [row], "", store.now()).includes('value="undo"'));
    await store.mark(arrival.id, row.attempt!.id, "undo", "", row.actions.revision);
    row = (await store.desk("harbor-lofts"))[0];
    assert.equal(pendingUpdates(row).length, 1);
    assert.equal(row.updates!.history.find((entry) => !entry.undoneAt)!.pageHash, oldCopy.pageHash);
  } finally {
    await store.close();
  }
});

test("a refused update says so in the block, and Undo sits beside the mark it reverses", async () => {
  let page = originals["harbor-lofts"];
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]));
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  const arrival = await completed(store, "Sam");
  const server = createServer((req, res) => serve(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    serve = handler(store, base);
  const get = async () => (await fetch(base + "/desk?building=harbor-lofts")).text();
  const post = async (data: URLSearchParams) => {
    const response = await fetch(base + "/desk/actions", {
      method: "POST",
      redirect: "manual",
      headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
      body: data,
    });
    assert.equal(response.status, 303);
    return {
      location: response.headers.get("location")!,
      html: await (await fetch(base + response.headers.get("location"))).text(),
    };
  };
  try {
    page = page.replace("4:00 PM", "5:00 PM");
    const old = form(await get(), "/desk/actions", (body) => body.includes('value="sent"'));
    let row = (await store.desk("harbor-lofts"))[0];
    await store.mark(arrival.id, row.attempt!.id, "arranged", "", row.actions.revision);
    const refused = await post(old);
    assert(refused.location.includes(`guest=${arrival.id}&did=changed`));
    assert(refused.html.includes("your click wasn&#39;t saved"));
    const day = refused.html.slice(refused.html.indexOf('<section class="day"'));
    assert.equal((day.match(/<textarea /g) ?? []).length, 1, "the guest's sole message lives on the day card");
    const sent = await post(form(await get(), "/desk/actions", (body) => body.includes('value="sent"')));
    assert(!pendingUpdates((await store.desk("harbor-lofts"))[0]).length);
    let line = sent.html.slice(sent.html.indexOf(`id="arrival-${arrival.id}"`));
    assert(line.includes("Arranged at ") && /Message sent at [\s\S]*?Undo send/.test(line));
    assert(!line.includes("Waiting for a reply"));
    await post(form(sent.html, "/desk/actions", (body) => body.includes('value="undo"')));
    row = (await store.desk("harbor-lofts"))[0];
    assert(row.actions.settledAt);
    line = (await get()).slice((await get()).indexOf(`id="arrival-${arrival.id}"`));
    assert(line.includes('value="undo"') && !line.includes("Undo send"));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

test("a rule update asks for help once while open and never after the day task is closed", async () => {
  for (const sentBefore of [false, true]) {
    let page = originals["harbor-lofts"];
    const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]));
    await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
    try {
      const arrival = await completed(store, "Sam");
      let row = (await store.desk("harbor-lofts"))[0];
      if (sentBefore)
        await store.mark(arrival.id, row.attempt!.id, "sent", "", row.actions.revision, row.updates!.copy);
      await store.reply(arrival.token, row.attempt!.id, "parking", "help");
      page = page.replace("4:00 PM", "5:00 PM");
      row = (await store.desk("harbor-lofts"))[0];
      assert.equal((row.message.match(/just (?:reply|tell us) here\./gi) ?? []).length, 1);
      assert(row.message.includes("What can we do for you?"));
      for (const action of ["arranged", "not_about"]) {
        await store.mark(arrival.id, row.attempt!.id, action, "", row.actions.revision, row.updates!.copy);
        row = (await store.desk("harbor-lofts"))[0];
        assert.equal(pendingUpdates(row).length, 1);
        assert(!row.message.includes("What can we do for you?"));
        assert(!row.message.includes("Does all of this work for you?"));
        assert.equal((row.message.match(/[Jj]ust reply here\./g) ?? []).length, 1);
      }
    } finally {
      await store.close();
    }
  }
});

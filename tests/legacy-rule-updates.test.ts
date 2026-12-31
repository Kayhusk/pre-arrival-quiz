import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { Store } from "../src/store.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { migrate } from "../src/migrate.ts";
import { config, getBuilding } from "../src/config.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { sourceHash } from "../src/rules.ts";
import { changeAudience, pendingUpdates } from "../src/updates-view.ts";
import { deskPage } from "../src/desk-view.ts";
import { reviewPending } from "./desk-fixture.ts";

test("an upgraded send with unknown rules can receive current updates and keeps them through another save and Undo", async () => {
  const db = new PGlite("memory://");
  await db.exec(
    "CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  for (const file of readdirSync("migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name) && Number(name.split("_")[0]) < 40)
    .sort()) {
    const sql = readFileSync(`migrations/${file}`, "utf8");
    await db.exec(sql);
    await db.query("INSERT INTO schema_migrations(version,checksum) VALUES ($1,$2)", [
      file,
      createHash("sha256").update(sql).digest("hex"),
    ]);
  }
  const original = Object.fromEntries(
    config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]),
  );
  const building = "harbor-lofts";
  let page = original[building],
    tick = 0;
  const zero = Date.now(),
    now = () => new Date(zero + tick++ * 1000);
  const store = new Store(db, (id) => (id === building ? page : original[id]), now);
  try {
    const arrival = await store.createArrival({
      buildingId: building,
      guestName: "Ana",
      arrivalDate: addDays(dayInZone(getBuilding(building).timeZone, now()), 2),
    });
    const sent = new Date(zero - 86400000).toISOString();
    await db.query(
      "INSERT INTO desk_actions(arrival_id,context,message_sent_at,sent_by) VALUES ($1,'no-quiz',$2,'AB')",
      [arrival.id, sent],
    );
    await migrate(db);
    await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => original[id]) });
    const row = async () => (await store.desk(building)).find((r) => r.arrival.id === arrival.id)!;
    const legacy = (await row()).updates!.history[0];
    assert.equal(legacy.pageHash, null);
    assert.equal((await row()).updates!.baselineHash, null);
    assert.equal(Date.parse(legacy.recordedAt!), Date.parse(sent));

    page = page.replace("**10:00 PM to 8:00 AM**", "**9:00 PM to 8:00 AM**");
    let current = await row();
    assert.equal(pendingUpdates(current).length, 1, "the old send must not leave this guest outside all updates");
    assert.match(current.message, /9:00 PM/);
    assert.doesNotMatch(current.message, /Before:/, "the old message's wording is unknown");
    let desk = await store.deskWithReviews(building);
    const quiet = desk.reviews.find((c) => c.after.includes("9:00 PM"))!;
    assert(changeAudience(quiet, desk.rows).toTell.some((r) => r.arrival.id === arrival.id));
    const currentDesk = deskPage(building, desk.rows, "", now(), undefined, desk.reviews);
    assert(currentDesk.includes("Previous message sent at"));
    assert(!currentDesk.includes("went out before this change"));
    // An unresolved comparison is uncertainty, not proof that the guest was informed.
    const unresolved = { ...current, updates: { ...current.updates!, changes: [] } };
    const manual = deskPage(building, [unresolved], "", now(), undefined, [quiet]);
    assert(manual.includes("Ana") && manual.includes("No rules saved with the old link"));
    assert(manual.includes("1 needs checking by hand"));
    assert(!manual.includes("Everybody has been told") && !manual.includes("1 already informed"));
    assert(!manual.includes("1 doesn&#39;t need this change"));

    page = page.replace(
      "Parties and events are not allowed in any unit or on the roof terrace.",
      "Parties and events are not allowed anywhere in the building.",
    );
    await reviewPending(store, building);
    current = await row();
    assert.match(current.message, /9:00 PM/, "a later save cannot erase the earlier unsent update");
    assert.match(current.message, /not allowed anywhere in the building/);
    assert.equal((current.message.match(/9:00 PM/g) ?? []).length, 1);
    assert.equal(current.updates!.baselineHash, null);
    assert.equal(current.updates!.history.find((m) => m.id === legacy.id)!.pageHash, null);
    await store.mark(arrival.id, null, "sent", "", current.actions.revision, current.updates!.copy);
    current = await row();
    assert.equal(current.updates!.baselineHash, sourceHash(page));
    assert.equal(pendingUpdates(current).length, 0);
    await store.mark(arrival.id, null, "undo", "", current.actions.revision);
    current = await row();
    assert.equal(current.updates!.baselineHash, null);
    assert.match(current.message, /9:00 PM/);
    assert.match(current.message, /not allowed anywhere in the building/);
    desk = await store.deskWithReviews(building);
    const html = deskPage(building, desk.rows, "", now(), undefined, desk.reviews);
    assert(!html.includes("1 already informed"));
  } finally {
    await store.close();
  }
});

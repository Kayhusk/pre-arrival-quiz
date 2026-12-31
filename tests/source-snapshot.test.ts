import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../src/store.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { config } from "../src/config.ts";
import { RuleSource } from "../src/rule-source.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { deskPage } from "../src/desk-view.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import { handler } from "../src/http.ts";

const originals = Object.fromEntries(config.buildings.map((b) => [b.id, readFileSync(`rules/${b.rulesFile}`, "utf8")]));

test("a quiz start uses the same application clock as submissions and messages", async () => {
  const now = () => new Date("2027-04-19T16:00:00Z"),
    store = new Store("memory://", (id) => originals[id], now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Clock check",
      arrivalDate: "2027-04-20",
    });
    const attempt = await store.start(arrival.token);
    assert.equal(Date.parse(attempt.startedAt), now().getTime());
  } finally {
    await store.close();
  }
});

test("a quiz stand-in is never remembered as a successfully read page", async () => {
  const now = () => new Date(),
    store = new Store(
      "memory://",
      () => {
        throw new Error("unreadable");
      },
      now,
    );
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  try {
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Waiting",
      arrivalDate: dayInZone("America/Bogota", now()),
    });
    for (const attempt of [1, 2]) {
      const rows = await store.desk("harbor-lofts");
      assert.equal(rows[0].rules.updatesHeld, true, `look ${attempt}`);
      assert.deepEqual(rows[0].updates!.changes, []);
      assert.equal(rows[0].updates!.copy.pageHash, null);
      assert(
        deskPage("harbor-lofts", rows, "", now()).includes("Updates are on hold until we can load the house rules."),
      );
    }
    assert.equal((await store.db.query("SELECT hash FROM rule_pages")).rows.length, 0);
    const shown = (await store.desk("harbor-lofts"))[0];
    const server = createServer((req, res) => serve(req, res));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`,
      serve = handler(store, base);
    try {
      const response = await fetch(`${base}/api/desk/${arrival.id}/actions`, {
        method: "POST",
        signal: AbortSignal.timeout(3000),
        headers: { origin: base, "content-type": "application/json", "idempotency-key": "source-outage-send-01" },
        body: JSON.stringify({
          action: "sent",
          attemptId: null,
          revision: shown.actions.revision,
          draftId: shown.updates!.copy.draftId,
        }),
      });
      assert.equal(response.status, 409, await response.clone().text());
      const failure = await response.json();
      assert.equal(failure.error, "rules_unread");
      assert.match(failure.message, /Not saved.*house rules.*write down/i);
      for (const action of ["sent", "arranged"]) {
        const refused = await fetch(base + "/desk/actions", {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(3000),
          headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            requestId: `source-outage-form-${action}`,
            buildingId: "harbor-lofts",
            arrivalId: arrival.id,
            attemptId: "",
            revision: String(shown.actions.revision),
            draftId: shown.updates!.copy.draftId!,
            state: action,
          }),
        });
        assert.equal(refused.status, 303);
        const target = refused.headers.get("location")!;
        assert.equal(new URL(target, base).searchParams.get("did"), "unread");
        const page = await (await fetch(base + target, { signal: AbortSignal.timeout(3000) })).text();
        assert.match(page, /Not saved.*house rules.*write down/i);
        assert(!page.includes("This guest was changed in another window"));
      }
      assert.equal((await fetch(base + "/api/health", { signal: AbortSignal.timeout(3000) })).status, 200);
      assert.equal((await store.db.query("SELECT id FROM desk_journal")).rows.length, 0);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    await store.close();
  }
});

for (const reader of ["local", "configured"] as const) {
  test(`${reader} outage views and a recorded old copy retain the real source read time`, async () => {
    let readable = true,
      offset = 0;
    const zero = Date.now(),
      now = () => new Date(zero + offset++),
      store = new Store(
        "memory://",
        (id) => {
          if (!readable) throw new Error("unreadable");
          return originals[id];
        },
        now,
      );
    await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
    if (reader === "configured") {
      const source = new RuleSource(store.db, "http://127.0.0.1:8811", {
        now,
        fetcher: async () => {
          if (!readable) throw new Error("unreadable");
          return new Response(originals["harbor-lofts"], { headers: { "content-type": "text/markdown" } });
        },
      });
      store.rulesReader = (id) => source.refresh(id);
    }
    try {
      const arrival = await store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "Saved copy",
        arrivalDate: addDays(dayInZone("America/Bogota", now()), 1),
      });
      const shown = (await store.desk("harbor-lofts"))[0];
      const readTime = async () =>
        (
          await store.db.query<{ at: string }>("SELECT seen_at::text AS at FROM rule_pages WHERE building_id=$1", [
            "harbor-lofts",
          ])
        ).rows[0].at;
      const before = await readTime();
      readable = false;
      offset += 3600000;
      await store.desk("harbor-lofts");
      await store.desk("harbor-lofts");
      await store.mark(arrival.id, null, "sent", "", shown.actions.revision, shown.updates!.copy);
      assert.equal(await readTime(), before);
      const rows = await store.desk("harbor-lofts"),
        page = deskPage("harbor-lofts", rows, "", now());
      assert(page.includes("Check before sending. Last read"));
      assert(!rows[0].rules.updatesHeld);
    } finally {
      await store.close();
    }
  });
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { pageCheckKey, unexplainedPlaces, checkPages } from "../src/page-checks.ts";
import { Store } from "../src/store.ts";
import { config } from "../src/config.ts";
import { checkedRecordings } from "../src/quizzes.ts";
import { addDays, dayInZone } from "../src/dates.ts";
import { deskPage } from "../src/desk-view.ts";
import { handler } from "../src/http.ts";

test("page checks ignore commas, emphasis and bullet order, but keep moves, signs and non-sentence content", () => {
  const before = "# Rules\n## Gym\n- Open all day.\n- Bring a towel.\n## Roof\n- Closed for repairs.\n";
  const cosmetic = "# Rules\n## Gym\n- **Bring a towel.**\n- Open, all day.\n## Roof\n- Closed for repairs.\n";
  assert.equal(pageCheckKey(before), pageCheckKey(cosmetic));
  assert.deepEqual(unexplainedPlaces(before, cosmetic), []);
  assert(unexplainedPlaces(before, before.replace("Gym", "Wellness")).length);
  assert.deepEqual(unexplainedPlaces(before, before.replace("Gym", "Wellness")).sort(), ["Gym", "Wellness"]);
  assert.deepEqual(
    unexplainedPlaces(before, before.replace("# Rules", "# Rules 2027")),
    [""],
    "a changed title uses the unnamed-page notice, not every section",
  );
  const moved = before
    .replace("Open all day.", "Closed for repairs.")
    .replace(/Closed for repairs\.\n$/, "Open all day.\n");
  assert(unexplainedPlaces(before, moved).length, "swapped sentences need a check even when there is no draft");
  for (const [a, b] of [
    ["## Pool hours\n", "## Pool hours: until 8 PM\n"],
    ["## Symbols\nUse # for the gate.\n", "## Symbols\nUse * for the gate.\n"],
    ["## Access\n    gate 123\n", "## Access\n    gate 456\n"],
    ["## Access\n```\ngate 123\n```\n", "## Access\n```\ngate 456\n```\n"],
    ["## Directions\n[Map](https://example.test/old)\n", "## Directions\n[Map](https://example.test/new)\n"],
  ])
    assert(unexplainedPlaces(a, b).length, `${a} -> ${b}`);
  assert.deepEqual(
    unexplainedPlaces(before, before.replace("all day", "until 9 PM")),
    [],
    "a sentence card already shows an ordinary edit",
  );
});

const originals = Object.fromEntries(
  config.buildings.map((building) => [building.id, readFileSync(`rules/${building.rulesFile}`, "utf8")]),
);
async function world() {
  let page = originals["harbor-lofts"],
    tick = 0;
  const zero = Date.now(),
    now = () => new Date(zero + tick++);
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? page : originals[id]), now);
  await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
  const arrival = await store.createArrival({
    buildingId: "harbor-lofts",
    guestName: "Eli",
    arrivalDate: addDays(dayInZone("America/Bogota", now()), 1),
  });
  let attempt = await store.start(arrival.token);
  attempt = await store.saveStay(arrival.token, attempt.id, attempt.revision, {
    parking: "no",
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
  const rows = () => store.desk("harbor-lofts");
  await rows();
  return {
    store,
    arrival,
    now,
    rows,
    set: (next: string) => {
      page = next;
    },
    page: () => page,
  };
}

test("trip exclusions lead with the changed sentence outside the other changes' fold", async () => {
  const w = await world();
  try {
    w.set(
      w.page().replace("$18 per night", "$25 per night").replace("4:00 PM", "5:00 PM").replace("8:00 AM", "7:00 AM"),
    );
    const rows = await w.rows(),
      row = rows[0];
    let html = deskPage("harbor-lofts", rows, "", w.now());
    const trip = html.match(/<details class="rule-change trip-review">[^]*?<\/summary>/)?.[0];
    assert(trip, html);
    assert(
      trip.includes("$25") && trip.includes("1 left out") && trip.includes("No car") && trip.includes("Review"),
      trip,
    );
    assert(
      html.indexOf(trip) < html.indexOf('class="change-review"'),
      "trip exclusions must be outside and before the outer fold",
    );
    assert(html.includes("Review 2 changes and who&#39;s left out"), html);
    const excluded = row.updates!.changes.find((change) => change.excluded.length)!;
    await w.store.setAudience("harbor-lofts", row.updates!.pageHash, excluded.id, false, "nobody");
    html = deskPage("harbor-lofts", await w.rows(), "", w.now());
    assert(!html.includes('class="trip-exclusions"'), "a Tell nobody choice is not a trip exclusion");
    w.set(
      w
        .page()
        .replace(
          " A spot must be booked in advance and costs **$25 per night**; it is not included in the reservation.",
          "",
        ),
    );
    html = deskPage("harbor-lofts", await w.rows(), "", w.now());
    const removal = html.match(/<details class="rule-change trip-review">[^]*?<\/summary>/)?.[0];
    assert(
      removal && removal.includes("$18") && !removal.includes("spots"),
      "the visible removal must show the omitted price, not the unchanged sentence before it",
    );
  } finally {
    await w.store.close();
  }
});

test("page checks survive a cosmetic edit and a send, and Checked acknowledges only the shown pair", async () => {
  const w = await world();
  const server = createServer((req, res) => serve(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    serve = handler(w.store, base);
  try {
    const original = w.page();
    w.set(original.replace("## Parking", "## Car parking").replace("4:00 PM", "5:00 PM"));
    const rows = await w.rows(),
      shown = rows[0].updates!.pageChecks!;
    assert(shown.length);
    const first = deskPage("harbor-lofts", rows, "", w.now());
    assert(first.includes("Check changes in") && first.includes('action="/desk/page-checks"'));
    assert(first.indexOf('class="page-check"') < first.indexOf('id="update-'), "the check is visible before drafts");
    const row = rows[0];
    await w.store.mark(row.arrival.id, row.attempt!.id, "sent", "", row.actions.revision, row.updates!.copy);
    w.set(w.page().replace("every day", ", every day"));
    assert.deepEqual(
      (await w.rows())[0].updates!.pageChecks!.map((check) => check.id),
      shown.map((check) => check.id),
    );
    const form = first.match(/<form method="post" action="\/desk\/page-checks">([^]*?)<\/form>/)![1];
    const data = new URLSearchParams();
    for (const input of form.matchAll(/name="([^"]+)" value="([^"]*)"/g))
      data.set(input[1], input[2].replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&"));
    const post = (body: URLSearchParams) =>
      fetch(base + "/desk/page-checks", {
        method: "POST",
        redirect: "manual",
        headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
        body,
      });
    const invalid = new URLSearchParams(data);
    invalid.set("checkIds", '["unknown"]');
    assert.equal((await post(invalid)).status, 409);
    const response = await post(data);
    assert.equal(response.status, 303, await response.text());
    assert(!response.headers.get("location")!.includes("sent"));
    assert.equal((await w.rows())[0].updates!.pageChecks!.length, 0);
    assert.equal((await post(data)).status, 303, "the form's own key makes a repeated Checked press harmless");
    w.set(original);
    const reverse = (await w.rows())[0].updates!.pageChecks!;
    assert(reverse.length, "the reverse page pair requires its own check");
    await checkPages(
      w.store.db,
      "harbor-lofts",
      reverse.map((check) => check.id),
      w.now(),
    );
    w.set(original.replace("## Parking", "## Car parking").replace("4:00 PM", "5:00 PM"));
    const repeated = (await w.rows())[0].updates!.pageChecks!;
    assert(repeated.length, "the third occurrence must not reuse the first occurrence's acknowledgement");
    assert(!shown.some((check) => repeated.some((again) => again.id === check.id)));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await w.store.close();
  }
});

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

  assert.deepEqual(
    unexplainedPlaces(before, before.replace("Gym", "Wellness")),
    [],
    "the heading card already asks about this",
  );
  assert.deepEqual(
    unexplainedPlaces(before, before.replace("# Rules", "# Rules 2027")),
    [""],
    "a changed title uses the unnamed-page notice, not every section",
  );
  const moved = before
    .replace("Open all day.", "Closed for repairs.")
    .replace(/Closed for repairs\.\n$/, "Open all day.\n");
  assert.deepEqual(unexplainedPlaces(before, moved), [], "the moved lines have their own cards");
  const start = "Allowed here.\n\n- Plants.\n- Candles.\n\nNot allowed here.\n\n- Grills.";
  assert(unexplainedPlaces(start, start.replace("- Candles.\n", "") + "\n- Candles.").length);
  for (const [a, b] of [
    ["## Pool hours\n", "## Pool hours: until 8 PM\n"],
    ["## Symbols\nUse # for the gate.\n", "## Symbols\nUse * for the gate.\n"],
    ["## Access\n    gate 123\n", "## Access\n    gate 456\n"],
    ["## Roof\nNo glass.\n", "## Roof\n> No glass.\n"],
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

test("an older manual check without its page pair shows current words and names the missing copy", async () => {
  const building = "harbor-lofts";
  const current = "## Arrival\nFees at check-out:\n- Missing key: $60\n- Broken glass: $15\n";
  const store = new Store("memory://", (id) => (id === building ? current : originals[id]));
  try {
    await store.init({ loadCheckedQuizzes: async () => [] });
    await store.db.query("INSERT INTO page_checks(id,building_id,places) VALUES ($1,$2,$3)", [
      "older-check",
      building,
      JSON.stringify(["Arrival"]),
    ]);
    const desk = await store.deskWithReviews(building);
    const html = deskPage(building, desk.rows, "", new Date(), undefined, desk.reviews, desk.pageChecks);
    assert.match(
      html,
      /class="page-check"[^]*Before[^]*earlier copy is unavailable[^]*Now[^]*Missing key: \$60[^]*Broken glass: \$15/,
    );
    assert.doesNotMatch(html, /Before<\/h4>\s*<\/div>/);
    assert.doesNotMatch(html, /## Arrival|\*\*|\n- Missing/);
  } finally {
    await store.close();
  }
});

test("a regrouped fee paragraph is covered by its wording cards without a manual hint", async () => {
  const building = "pine-court";
  const before = "## Arrival\nCheck-in is at **3:00 PM**. Leave both keys on the counter. A missing key costs $60.\n";
  const after =
    "## Arrival\nCheck-in is at **3:00 PM**. Leave both keys on the counter. Fees at check-out:\n- Missing key: $90\n- Lock change: $40\n";
  let page = before;
  const store = new Store("memory://", (id) => (id === building ? page : originals[id]));
  try {
    await store.init({ loadCheckedQuizzes: async () => [] });
    await store.deskWithReviews(building);
    page = after;
    const desk = await store.deskWithReviews(building);
    const html = deskPage(building, desk.rows, "", new Date(), undefined, desk.reviews, desk.pageChecks);
    assert.doesNotMatch(html, /class="page-check"/);
    const cards = desk.reviews.map((review) => review.before + "\n" + review.after).join("\n");
    assert.match(cards, /missing key costs \$60/);
    assert.match(cards, /Missing key: \$90/);
    assert.match(cards, /Lock change: \$40/);
  } finally {
    await store.close();
  }
});

test("a page title check quotes only the text before the first named section", async () => {
  const building = "harbor-lofts";
  let page = "# House rules\nRead this before booking.\n## Arrival\nCheck-in is at 3 PM.\n";
  const store = new Store("memory://", (id) => (id === building ? page : originals[id]));
  try {
    await store.init({ loadCheckedQuizzes: async () => [] });
    await store.deskWithReviews(building);
    page = page.replace("# House rules", "# House rules (winter)");
    const checks = (await store.deskWithReviews(building)).pageChecks!;
    assert(checks.length);
    const text = checks.flatMap((check) => [...check.details!.before, ...check.details!.after]).join("\n");
    assert.match(text, /House rules \(winter\)/);
    assert.match(text, /Read this before booking/);
    assert.doesNotMatch(text, /Arrival|Check-in/);
  } finally {
    await store.close();
  }
});

test("identical displayed section checks share one hint and acknowledge both stored rows", async () => {
  const building = "harbor-lofts";
  const store = new Store("memory://", (id) => originals[id]);
  try {
    await store.init({ loadCheckedQuizzes: async () => [] });
    for (const id of ["older-a", "older-b"]) {
      await store.db.query("INSERT INTO page_checks(id,building_id,places) VALUES ($1,$2,$3)", [
        id,
        building,
        JSON.stringify(["Parking"]),
      ]);
    }
    const desk = await store.deskWithReviews(building);
    assert.equal(desk.pageChecks!.length, 1);
    const check = desk.pageChecks![0];
    assert.deepEqual(check.ids!.toSorted(), ["older-a", "older-b"]);
    await checkPages(store.db, building, check.ids!, new Date());
    assert.equal((await store.deskWithReviews(building)).pageChecks?.length ?? 0, 0);
  } finally {
    await store.close();
  }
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

test("a settled change shows the price and trip reason before its reader controls, a removal asks separately", async () => {
  const w = await world();
  try {
    w.set(
      w.page().replace("$18 per night", "$25 per night").replace("4:00 PM", "5:00 PM").replace("8:00 AM", "7:00 AM"),
    );
    const desk = async () => {
      const { rows, reviews } = await w.store.deskWithReviews("harbor-lofts");
      return {
        reviews,
        html: deskPage("harbor-lofts", rows, "", w.now(), { guest: "", did: "", review: true }, reviews),
      };
    };
    const { reviews, html } = await desk();
    const cards = [...html.matchAll(/<article class="rule-change">([^]*?)<\/article>/g)].map((m) => m[1]);
    assert.equal(cards.length, 3);
    const trip = cards.find((c) => c.includes("No car"))!;
    const visible = trip.split("<details>")[0];
    assert.match(visible, /\$25/);
    assert.match(visible, /1 doesn&#39;t need this change/);
    assert.match(visible, /Eli<\/a> · No car/);
    assert.match(trip, /Change who this is for/);
    const price = reviews.find((c) => c.after.includes("$25"))!;
    await w.store.setAudience("harbor-lofts", price.pageHash, price.id, false, "unchanged", price.revision);
    const wording = (await desk()).html;
    assert.match(wording, /Eli<\/a> · Nothing changed for guests/);
    assert(!wording.includes("Eli</a> · No car"));
    w.set(
      w
        .page()
        .replace(
          " A spot must be booked in advance and costs **$25 per night**; it is not included in the reservation.",
          "",
        ),
    );
    const removal = (await desk()).html.split("Gone from the page</h4>")[1]?.split("<form")[0];
    assert(
      removal && removal.includes("$25") && !removal.includes("spots"),
      "show only the deleted sentence from the previous save",
    );
  } finally {
    await w.store.close();
  }
});

test("Even without guests the desk shows both versions of a door code and links to the section", async () => {
  let current = originals["harbor-lofts"] + "\n## Front door\n\n```\n4417\n```\n";
  const store = new Store("memory://", (id) => (id === "harbor-lofts" ? current : originals[id]));
  try {
    await store.init({ loadCheckedQuizzes: async () => checkedRecordings((id) => originals[id]) });
    const desk = async () => {
      const d = await store.deskWithReviews("harbor-lofts");
      return deskPage("harbor-lofts", d.rows, "", new Date(), undefined, d.reviews, d.pageChecks);
    };
    await desk();
    current = current.replace("4417", "5521");
    const html = await desk();
    assert.match(html, /class="page-check"[^]*Before[^]*4417[^]*Now[^]*5521/);
    assert.match(html, /href="\/rules\/harbor-lofts\?from=desk#part-\d+"/);
    current += "\n## Hall\nDo not leave bags here.";
    const later = await desk();
    assert.match(later, /Before[^]*4417[^]*Now[^]*5521/);
    assert.doesNotMatch(later.split('class="page-check"')[1].split("</form>")[0], /leave bags/);
  } finally {
    await store.close();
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
    w.set(original.replace("## Parking", "## Parking\n\n    Call the desk\n").replace("4:00 PM", "5:00 PM"));
    const { rows, reviews } = await w.store.deskWithReviews("harbor-lofts"),
      shown = rows[0].updates!.pageChecks!;
    assert(shown.length);
    const first = deskPage("harbor-lofts", rows, "", w.now(), undefined, reviews);
    assert(first.includes("Check changes in") && first.includes('action="/desk/page-checks"'));
    const panel = first.slice(first.indexOf('id="rule-updates"'));
    assert(
      panel.includes('class="page-check"') &&
        panel.indexOf('class="page-check"') < panel.indexOf('class="rule-change"'),
      "the check leads the changes section",
    );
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
    w.set(original.replace("## Parking", "## Parking\n\n    Call the desk\n").replace("4:00 PM", "5:00 PM"));
    const repeated = (await w.rows())[0].updates!.pageChecks!;
    assert(repeated.length, "the third occurrence must not reuse the first occurrence's acknowledgement");
    assert(!shown.some((check) => repeated.some((again) => again.id === check.id)));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await w.store.close();
  }
});

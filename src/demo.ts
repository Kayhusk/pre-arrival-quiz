import { readFileSync } from "node:fs";
import { config, getBuilding } from "./config.ts";
import { dayInZone, addDays } from "./dates.ts";
import { subjectFor } from "./subjects.ts";
import type { StayAnswer } from "./stay.ts";
import type { Store } from "./store.ts";

type Demo = {
  buildingId: string;
  name: string;
  oldName?: string;
  days: number;
  notTaken?: boolean;
  stay?: Record<string, StayAnswer>;
  changes?: Record<string, "wrong" | "partial" | "unsure">;
  state?: "sent" | "arranged";
};
const guests: Demo[] = JSON.parse(readFileSync("fixtures/demo-guests.json", "utf8"));

/** The desk can install only these fixtures. The script never receives an answer key or a guest link. */
export async function seedDemo(base: string, code = "", _now = new Date()) {
  const url = new URL(base);
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    throw new Error("Use only the app origin.");
  if (code && url.protocol !== "https:" && url.hostname !== "127.0.0.1")
    throw new Error("Use HTTPS for staff sign-in.");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (code) headers.origin = url.origin;
  if (code) headers.authorization = "Basic " + Buffer.from("desk:" + code.trim()).toString("base64");
  const response = await fetch(url.origin + "/desk/sample-guests", {
    method: "POST",
    headers,
    body: "{}",
    signal: AbortSignal.timeout(config.demoTimeoutMs),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Demo setup returned HTTP ${response.status}. Existing guests were preserved.`);
  return (await response.json()) as { created: number; skipped: number };
}

// Older releases created the entire dated set without a marker. Never infer a sample from a name alone.
export async function recogniseFixtureSet(store: Store) {
  const old = guests.map((g) => g.oldName ?? "Demo " + g.name);
  const rows = (
    await store.db.query<{ id: string; name: string; house: string; day: string }>(
      "SELECT id,guest_name AS name,building_id AS house,arrival_date AS day FROM arrivals WHERE NOT is_demo AND guest_name=ANY($1::text[])",
      [old],
    )
  ).rows;
  if (!rows.length) return;
  // A seed on a second day created a second set. Reconstruct each run by its start date.
  const runs = new Map<string, Map<number, string>>();
  for (const row of rows) {
    const i = guests.findIndex((g, index) => g.buildingId === row.house && old[index] === row.name);
    if (i < 0) continue;
    const date = addDays(row.day, -guests[i].days);
    const run = runs.get(date) ?? new Map<number, string>();
    if (!run.has(i)) run.set(i, row.id);
    runs.set(date, run);
  }
  const dates = [...runs.keys()].filter((date) => runs.get(date)!.size === guests.length).sort();
  if (!dates.length) return;
  await store.db.transaction(async (tx) => {
    // Preserve older stays on their dates. Each fixture can have only one moving booking.
    const moving = new Set(
      (await tx.query<{ guest_name: string }>("SELECT guest_name FROM arrivals WHERE demo_days IS NOT NULL")).rows.map(
        (r) => r.guest_name,
      ),
    );
    for (const date of dates)
      for (const [i, id] of runs.get(date)!) {
        const guest = guests[i];
        const days = date === dates.at(-1) && !moving.has(guest.name) ? guest.days : null;
        await tx.query("UPDATE arrivals SET is_demo=true,demo_days=$1,guest_name=$3 WHERE id=$2 AND NOT is_demo", [
          days,
          id,
          guest.name,
        ]);
      }
  });
}

export async function installSamples(store: Store) {
  await recogniseFixtureSet(store);
  let created = 0,
    skipped = 0;
  for (const guest of guests) {
    const existing = await store.db.query(
      "SELECT id FROM arrivals WHERE building_id=$1 AND guest_name=$2 AND demo_days IS NOT NULL",
      [guest.buildingId, guest.name],
    );
    if (existing.rows.length) {
      skipped++;
      continue;
    }
    const arrivalDate = addDays(dayInZone(getBuilding(guest.buildingId).timeZone, store.now()), guest.days);
    const arrival = await store.createArrival(
      { buildingId: guest.buildingId, guestName: guest.name, arrivalDate },
      undefined,
      guest.days,
    );
    created++;
    if (guest.notTaken) continue;
    const started = await store.start(arrival.token),
      attempt = guest.stay ? await store.saveStay(arrival.token, started.id, started.revision, guest.stay) : started,
      quiz = await store.quiz(attempt.quizId);
    const answers = Object.fromEntries(
      quiz.questions.map((q) => {
        const change = guest.changes?.[q.id] ?? guest.changes?.[subjectFor(q)];
        const wrong = q.options.find((o) => !q.correctOptionIds.includes(o.id))!;
        return [
          q.id,
          {
            optionIds:
              change === "unsure"
                ? []
                : change === "wrong"
                  ? [wrong.id]
                  : change === "partial"
                    ? q.correctOptionIds.slice(0, 1)
                    : q.correctOptionIds,
            unsure: change === "unsure",
          },
        ];
      }),
    );
    const saved = await store.save(arrival.token, attempt.id, attempt.revision, answers);
    await store.submit(arrival.token, attempt.id, saved.revision, true);
    if (guest.state) await store.mark(arrival.id, attempt.id, guest.state, "", 0);
  }
  return { created, skipped };
}

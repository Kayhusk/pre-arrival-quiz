import { idempotent } from "./idempotency.ts";
import { randomUUID } from "node:crypto";
import { AppError, getBuilding } from "./config.ts";
import { dayInZone, addDays } from "./dates.ts";
import type { Store } from "./store.ts";

/** New trials have a fixed arrival date and do not count as examples for learning. */
export async function createTrial(
  store: Store,
  buildingId: string,
  requestId: string,
  dailyLimit: number,
  names: readonly string[],
) {
  const b = getBuilding(buildingId);
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 1 || !names.length)
    throw new AppError(503, "trial_unavailable", "Sample bookings are unavailable.");
  const now = store.now(),
    day = now.toISOString().slice(0, 10),
    tomorrow = addDays(dayInZone(b.timeZone, now), 1);
  return idempotent(store.db, { key: requestId, role: "guest", path: "/try" }, { buildingId }, async (tx) => {
    // Serialize duplicate submissions and the limit across all instances and buildings.
    await tx.query("INSERT INTO trial_days(day) VALUES ($1) ON CONFLICT DO NOTHING", [day]);
    const { used } = (await tx.query<{ used: number }>("SELECT used FROM trial_days WHERE day=$1 FOR UPDATE", [day]))
      .rows[0];
    if (used >= dailyLimit)
      throw new AppError(429, "trial_limit", "Today’s sample bookings are full. Try again tomorrow.");
    const id = randomUUID(),
      token = randomUUID(),
      sampleName = names[used % names.length];
    await tx.query(
      "INSERT INTO arrivals(id,building_id,guest_name,arrival_date,token,is_demo) VALUES ($1,$2,$3,$4,$5,true)",
      [id, buildingId, sampleName, tomorrow, token],
    );
    await tx.query("UPDATE trial_days SET used=used+1 WHERE day=$1", [day]);
    return token;
  });
}

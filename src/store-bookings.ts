import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding } from "./config.ts";
import { arrivalDay, dayInZone, addDays } from "./dates.ts";
import type { Arrival } from "./model.ts";
import type { Store } from "./store.ts";
import { demoArrival } from "./demo-date.ts";
import { idempotent, type RequestIdentity } from "./idempotency.ts";
import { arrivalColumns } from "./store-queries.ts";

export async function arrival(this: Store, token: string): Promise<Arrival> {
  const result = await this.db.query<Arrival>(`SELECT ${arrivalColumns} FROM arrivals WHERE token=$1`, [token]);
  if (!result.rows[0]) throw new AppError(404, "link_not_found", "This link does not open a quiz.");
  return demoArrival(result.rows[0], this.now());
}
export async function createArrival(
  this: Store,
  input: { buildingId: string; guestName: string; arrivalDate: string },
  key?: string | RequestIdentity,
  demoDays?: number,
): Promise<Arrival> {
  const building = getBuilding(input.buildingId);
  const name =
    typeof input.guestName === "string" ? input.guestName.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim() : "";
  if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(name) || name.length > config.guestNameLimit)
    throw new AppError(400, "invalid_name", "Use a short visible made-up guest name.");
  if (
    typeof input.arrivalDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.arrivalDate) ||
    !Number.isFinite(Date.parse(input.arrivalDate)) ||
    new Date(input.arrivalDate).toISOString().slice(0, 10) !== input.arrivalDate
  )
    throw new AppError(400, "invalid_date", "Use a valid arrival date.");
  const today = dayInZone(building.timeZone, this.now());
  if (input.arrivalDate < today || input.arrivalDate > addDays(today, config.arrivalWindowDays))
    throw new AppError(
      400,
      "arrival_out_of_range",
      `Choose a day from today to ${arrivalDay(addDays(today, config.arrivalWindowDays), today)}.`,
    );
  const create = async (db: import("./database.ts").Queries) => {
    const row: Arrival = {
      buildingId: input.buildingId,
      arrivalDate: input.arrivalDate,
      guestName: name,
      id: randomUUID(),
      token: randomUUID(),
      isDemo: demoDays !== undefined,
      demoDays: demoDays ?? null,
    };
    await db.query(
      "INSERT INTO arrivals(id,building_id,guest_name,arrival_date,token,is_demo,demo_days) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [row.id, row.buildingId, row.guestName, row.arrivalDate, row.token, row.isDemo, row.demoDays],
    );
    return row;
  };
  return key
    ? idempotent(this.db, typeof key === "string" ? { key, role: "desk", path: "/arrivals" } : key, input, create)
    : create(this.db);
}

import { getBuilding } from "./config.ts";
import { dayInZone, addDays } from "./dates.ts";
import type { Arrival } from "./model.ts";

/** Only the fixtures move with the building's clock. A visitor's trial has a fixed date. */
export function demoArrival<T extends Arrival & { demoDays?: number | null }>(arrival: T, now: Date): T {
  if (arrival.demoDays == null) return arrival;
  const today = dayInZone(getBuilding(arrival.buildingId).timeZone, now);
  return { ...arrival, arrivalDate: addDays(today, arrival.demoDays) };
}

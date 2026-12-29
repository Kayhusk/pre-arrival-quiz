const plain = (day: string) => new Date(`${day}T12:00:00Z`);
export const dayInZone = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export const addDays = (day: string, count: number) =>
  new Date(plain(day).getTime() + count * 86_400_000).toISOString().slice(0, 10);
/** "Wed, Dec 30", with the year as soon as it isn't the current one. */
export const shortDay = (day: string, today: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" as const }),
  }).format(plain(day));
/** "Dec 29" for a plain date, "Tue, Dec 29, 4:49 AM" for a point in time. */
export const readAt = (value: string, timeZone: string) =>
  value.length === 10
    ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(plain(value))
    : new Intl.DateTimeFormat("en-US", {
        timeZone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(value));
export function arrivalDay(day: string, today: string): string {
  const relative = day === today ? "today, " : day === addDays(today, 1) ? "tomorrow, " : "";
  return relative + shortDay(day, today);
}

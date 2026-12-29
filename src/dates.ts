const plain = (day: string) => new Date(`${day}T12:00:00Z`);
export const dayInZone = (timeZone: string, now = new Date()) => new Intl.DateTimeFormat('en-CA', {timeZone, year:'numeric', month:'2-digit', day:'2-digit'}).format(now);
export const addDays = (day: string, count: number) => new Date(plain(day).getTime() + count * 86_400_000).toISOString().slice(0,10);
export const shortDay = (day: string) => new Intl.DateTimeFormat('en-US', {timeZone:'UTC', weekday:'short', month:'short', day:'numeric'}).format(plain(day));
export function arrivalDay(day: string, today: string): string {
  const relative = day === today ? 'today, ' : day === addDays(today,1) ? 'tomorrow, ' : '';
  return relative + shortDay(day);
}

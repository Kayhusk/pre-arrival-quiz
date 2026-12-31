import { showLocalNotice } from "./staff-display.ts";
import { config } from "./config.ts";
import { normalizeQuote } from "./quizzes.ts";
import { t } from "./text.ts";
import { h } from "./views.ts";
import { dayInZone, addDays, shortDay } from "./dates.ts";
export const rule = (text: string) => `<blockquote class="says">&ldquo;${h(normalizeQuote(text))}&rdquo;</blockquote>`;
export const hidden = (name: string, value: unknown) => `<input type="hidden" name="${h(name)}" value="${h(value)}">`;
export const unique = (items: string[]) => [...new Set(items)];
export function clock(timeZone: string, now: Date) {
  const today = dayInZone(timeZone, now);
  const inDays = (n: number) => addDays(today, n);
  const tomorrow = inDays(1),
    yesterday = inDays(-1);
  const short = (day: string) => shortDay(day, today);
  return {
    today,
    yesterday,
    soon: inDays(config.soonDays),
    since: inDays(-config.pastDays),
    date: short,
    day: (day: string) =>
      day === today
        ? t("desk.day.today")
        : day === tomorrow
          ? t("desk.day.tomorrow")
          : day === yesterday
            ? t("desk.day.yesterday")
            : short(day),
    time: (value: string) =>
      new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(value)),
    full: (value: string) =>
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(value)),
  };
}

export function staffPage(
  buildingId: string,
  page: "desk" | "manager" | "quizzes" | "booking" | "rules",
  title: string,
  summary: string,
  content: string,
  before = "",
) {
  const link = (href: string, label: string, here = false) =>
    here ? `<span aria-current="page">${h(label)}</span>` : `<a href="${h(href)}">${h(label)}</a>`;
  const front = page === "desk" || page === "booking",
    id = encodeURIComponent(buildingId);
  const pages =
    link("/", t("nav.home")) +
    (front
      ? link("/desk?building=" + id, t("nav.arrivals"), page === "desk") +
        link("/buildings/" + id, t("nav.book"), page === "booking")
      : link("/manager?building=" + id, t("nav.missed"), page === "manager") +
        link("/manager/quizzes?building=" + id, t("nav.ai"), page === "quizzes") +
        link("/manager/rules?building=" + id, t("nav.rules"), page === "rules"));
  const buildings = config.buildings
    .map((b) => {
      const key = encodeURIComponent(b.id);
      return link(
        page === "booking"
          ? "/buildings/" + key
          : "/" +
              (page === "quizzes" ? "manager/quizzes" : page === "rules" ? "manager/rules" : page) +
              "?building=" +
              key,
        b.name,
        b.id === buildingId,
      );
    })
    .join("");
  const exit = showLocalNotice()
    ? `<span class="local">${h(t(config.staffPagesNeedCode ? "nav.local" : "nav.demo"))}</span>`
    : `<form action="/sign-out" method="post"><button class="exit">${h(t("nav.exit"))}</button></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/staff.css">${page === "booking" ? '<link rel="stylesheet" href="/home.css">' : ""}<script src="/app.js" defer></script></head><body class="staff-page"><a class="skip" href="#content">${h(t("nav.skip"))}</a><header class="band"><div><nav aria-label="${h(t("nav.pages"))}">${pages}${exit}</nav><nav aria-label="${h(t("nav.buildings"))}">${buildings}</nav><h1>${h(title)}</h1>${summary ? `<p class="sum">${h(summary)}</p>` : ""}</div></header><main class="staff" id="content">${before}${content}<footer class="foot">${h(t("demo.note"))}</footer></main>${page === "desk" ? `<p id="fresh" role="status" hidden>${h(t("desk.fresh"))} <button type="button">${h(t("desk.refresh"))}</button></p>` : ""}</body></html>`;
}

import { config, getBuilding } from "./config.ts";
import { t } from "./text.ts";
import type { Arrival } from "./model.ts";
import { addDays, arrivalDay, dayInZone } from "./dates.ts";
import { h, hidden, layout, houseArt } from "./view-common.ts";
import { requestId } from "./idempotency.ts";
import { staffPage } from "./staff-common.ts";

const arrow =
  '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M3 10h14m-6-6 6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function home(open = false, full = false, paused = new Map<string, string>()) {
  return layout(
    t("home.tab"),
    `
    <header>
      <h1>${h(t("home.title"))}</h1>
      <p>${h(t("home.text"))}</p>
      ${full ? `<p class="notice" role="alert">${h(t("home.limit"))}</p>` : ""}
    </header>
    <div class="choices">${config.buildings
      .map(
        (b) => `
      <section class="place" aria-labelledby="name-${h(b.id)}">
        ${houseArt(b)}
        <h2 id="name-${h(b.id)}">${h(b.name)}</h2>
        ${
          paused.has(b.id)
            ? `<p class="quiet">${h(paused.get(b.id)!)}</p><a href="/rules/${h(b.id)}" aria-describedby="name-${h(b.id)}">${h(t("desk.rules"))}</a>`
            : `<form method="post" action="/try">
          ${hidden("buildingId", b.id)}${hidden("requestId", requestId())}
          <button class="main" aria-describedby="name-${h(b.id)}"${full ? " disabled" : ""}>${h(t("home.try"))}${arrow}</button>
        </form>`
        }
      </section>`,
      )
      .join("")}</div>
    <p class="personal">${h(t("home.link"))}</p>
    <nav class="doors" aria-labelledby="staff"><span id="staff">${h(t("home.staff"))}</span>
      <a href="/desk">${h(t("nav.desk"))}</a>
      <a href="/manager">${h(t("nav.manager"))}</a>
    </nav>
    ${open ? `<p class="quiet small">${h(t(config.staffPagesNeedCode ? "home.open" : "home.demo"))}</p>` : ""}`,
    "directory",
  );
}

export function registration(buildingId: string, now = new Date(), problem = "") {
  const b = getBuilding(buildingId),
    today = dayInZone(b.timeZone, now),
    last = addDays(today, config.arrivalWindowDays);
  const notice =
    problem === "date"
      ? t("try.problem.date", { day: arrivalDay(last, today) })
      : problem === "name"
        ? t("try.problem.name", { max: config.guestNameLimit })
        : "";
  return staffPage(
    b.id,
    "booking",
    t("try.title", { building: b.name }),
    "",
    `
    <section class="booking"><div class="place">${houseArt(b)}
      <div class="booking-body">
        <form method="post" action="/arrivals">
          ${hidden("buildingId", b.id)}${hidden("requestId", requestId())}
          ${notice ? `<p class="notice" role="alert" id="problem">${h(notice)}</p>` : ""}
          <label for="name">${h(t("try.name"))}</label>
          <input class="field" id="name" name="guestName" maxlength="${config.guestNameLimit}" required autocomplete="off"${problem === "name" ? ' aria-invalid="true" aria-describedby="problem" autofocus' : ""}>
          <label for="date">${h(t("try.date"))}</label>
          <input class="field" id="date" type="date" name="arrivalDate" min="${today}" max="${last}" required ${problem === "date" ? 'aria-invalid="true" aria-describedby="problem" autofocus' : 'aria-describedby="days"'}>
          ${problem === "date" ? "" : `<p class="quiet small" id="days">${h(t("try.days", { day: arrivalDay(last, today) }))}</p>`}
          <button class="main">${h(t("try.submit"))}${arrow}</button>
        </form>
      </div>
    </div></section>`,
  );
}

export function bookingLink(arrival: Arrival, message: string, now: Date) {
  const b = getBuilding(arrival.buildingId),
    day = arrivalDay(arrival.arrivalDate, dayInZone(b.timeZone, now));
  return staffPage(
    b.id,
    "booking",
    t("try.ready", { name: arrival.guestName, day }),
    "",
    `
    <section class="booking"><div class="place booking-body">
      <h2>${h(t("try.url"))}</h2>
      <textarea readonly rows="7" aria-label="${h(t("try.url"))}" id="guest-link">${h(message)}</textarea>
      <button class="main" hidden data-copy="guest-link">${h(t("try.copy"))}</button>
      <p id="copy-status" role="status" data-copied="${h(t("try.copied"))}" data-failed="${h(t("try.failed"))}"></p>
      <nav><a href="/desk?building=${h(b.id)}">${h(t("try.back"))}</a></nav>
    </div></section>`,
  );
}

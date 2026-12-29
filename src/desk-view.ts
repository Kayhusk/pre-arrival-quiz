import { config, getBuilding } from "./config.ts";
import { listed, t } from "./text.ts";
import { h } from "./view-common.ts";
import { subjectImage, subjectName, topicInSentence } from "./subjects.ts";
import { dayInZone, readAt } from "./dates.ts";
import { clock, hidden, rule, staffPage, unique } from "./staff-common.ts";
import { requestId } from "./idempotency.ts";
import type { DeskRow, Issue, Unasked } from "./model.ts";

/** What this guest believed or left out, in the option's own words. */
const belief = ({ question, result, knew }: Issue) => {
  const texts = (ids: string[]) =>
    question.options
      .filter((o) => ids.includes(o.id))
      .map((o) => `“${o.text}”`)
      .join(", ");
  return knew
    ? t("desk.knew")
    : result.unsure
      ? t("desk.unsure")
      : result.leftOpen
        ? t("desk.open")
        : result.wrongOptionIds.length
          ? t("desk.picked", { options: texts(result.wrongOptionIds) })
          : t("desk.missed", { options: texts(result.missedOptionIds) });
};
/** One topic: its drawing and name, and for each rule what the guest believed with what the house says right below. Two beliefs that the same sentence answers stand together above it, and no sentence stands twice as long as another one answers the belief. */
const topicCards = (issues: Issue[]) =>
  unique(issues.map((i) => subjectName(i.question)))
    .map((name) => {
      const here = issues.filter((i) => subjectName(i.question) === name),
        blocks: Issue[][] = [];
      for (const issue of here) {
        const same =
          issue.gone.length || issue.works
            ? undefined
            : blocks.find(([first]) => issue.says.length && issue.says.every((says) => first.says.includes(says)));
        if (same) same.push(issue);
        else blocks.push([issue]);
      }
      const told = new Set<string>();
      const block = (all: Issue[]) => {
        const [issue] = all,
          fresh = issue.says.filter((says) => !told.has(says)),
          says = fresh.length ? fresh : issue.says;
        says.forEach((sentence) => told.add(sentence));
        const thoughts = unique(all.map((i) => `<p class="belief${i.knew ? " knew" : ""}">${h(belief(i))}</p>`)).join(
          "",
        );
        return `<div class="believed">${thoughts}${says.map(rule).join("")}${issue.gone.length ? `<div class="gone"><p>${h(t("desk.gone"))}</p>${issue.gone.map(rule).join("")}</div>` : ""}${issue.works && !issue.knew ? `<p class="read">${h(t("desk.works"))}</p>` : ""}</div>`;
      };
      return `<li><h4>${subjectImage(here[0].question, 28)}${h(name)}</h4>${blocks.map(block).join("")}</li>`;
    })
    .join("");

/** What the guest said yes to and no question was about, in the same shape. */
const unaskedCards = (topics: Unasked[], page: string) =>
  topics
    .map(
      ({ id, rules, part, works }) =>
        `<li><h4>${subjectImage({ topics: [id], quotes: [] }, 28)}${h(subjectName({ topics: [id], quotes: [] }))}</h4><div class="believed unasked"><p class="belief knew">${h(t("desk.unasked"))}</p>${rules.map(rule).join("") || `<p><a class="rules-link" href="${h(page)}${part && `#${h(part)}`}">${h(t("desk.rules"))}</a></p>`}${works ? `<p class="read">${h(t("desk.works"))}</p>` : ""}</div></li>`,
    )
    .join("");

type Just = { guest: string; did: string };
/** `just` names the guest somebody has just pressed a button for: the page opens there and says what happened. */
export function deskPage(
  buildingId: string,
  allRows: DeskRow[],
  origin: string,
  now = new Date(),
  just: Just = { guest: "", did: "" },
) {
  const b = getBuilding(buildingId),
    when = clock(b.timeZone, now);
  const recent = allRows.filter((r) => r.arrival.arrivalDate >= when.since),
    rows = recent.filter((r) => r.arrival.arrivalDate >= when.today);
  /** A time alone means today. */
  const time = (at: string) =>
    dayInZone(b.timeZone, new Date(at)) === when.today
      ? when.time(at)
      : `${when.time(at)}, ${when.date(dayInZone(b.timeZone, new Date(at)))}`;
  const isPast = (r: DeskRow) => r.arrival.arrivalDate < when.today,
    closed = (r: DeskRow) => !!r.actions.settledAt;
  const contacts = (r: DeskRow) => r.issues.filter((i) => i.place.place === "contact");
  /** Where a guest stands within the day. It never depends on what the desk has marked, so nobody jumps away when a button is pressed. */
  const rank = (r: DeskRow) => Number(!r.help.length);

  const named = (row: DeskRow, label: string) =>
    `aria-label="${h(t("desk.for", { label, name: row.arrival.guestName }))}"`;
  const button = (row: DeskRow, state: string, label: string, style = "") =>
    `<button${style && ` class="${style}"`} name="state" value="${state}" ${named(row, label)}>${h(label)}</button>`;
  const form = (row: DeskRow, buttons: string) =>
    `<form method="post" action="/desk/actions">${hidden("requestId", requestId())}${hidden("revision", row.actions.revision)}${hidden("buildingId", b.id)}${hidden("arrivalId", row.arrival.id)}${hidden("attemptId", row.attempt?.submittedAt ? row.attempt.id : "")}${buttons}</form>`;
  const copy = (row: DeskRow, label: string, style = "") =>
    row.message
      ? `<button type="button"${style && ` class="${style}"`} data-copy="m-${h(row.arrival.id)}" ${named(row, label)} hidden>${h(label)}</button>`
      : "";
  /** The whole message is visible: the field grows with its text, and where a browser can't do that, the rows are estimated for a phone. */
  const message = (row: DeskRow) => {
    if (!row.message) return "";
    const text = row.message.replaceAll(/(?<=\s)\/(guest|rules)\//g, `${origin}/$1/`);
    const lines = text
      .split("\n")
      .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / config.messageLineLength)), 1);
    return `<details><summary>${h(t("desk.show"))}</summary><textarea class="field message" id="m-${h(row.arrival.id)}" rows="${lines}" readonly aria-label="${h(t("desk.message", { name: row.arrival.guestName }))}">${h(text)}</textarea></details>`;
  };
  const fold = (issues: Issue[]) =>
    issues.length
      ? `<details><summary>${h(t("desk.more", { x: issues.length }))}</summary><ul class="cases">${topicCards(issues)}</ul></details>`
      : "";
  const did = ({ arrival, actions }: DeskRow) => {
    if (arrival.id !== just.guest) return "";
    // The address stays in the browser: it must not claim something that has been undone since.
    const still = {
      sent: !!actions.messageSentAt && !actions.settledAt,
      arranged: actions.outcome === "arranged",
      not_about: actions.outcome === "not_about",
      undo: true,
      changed: true,
    };
    const key = just.did as keyof typeof still;
    return Object.hasOwn(still, key) && still[key] ? `<p class="did" tabindex="-1">${h(t(`desk.did.${key}`))}</p>` : "";
  };
  const holds = (list: DeskRow[]) => (list.some((r) => did(r)) ? " open" : "");
  const line = (row: DeskRow, kind: string, state: string, does = "", cases = "", extra = "") =>
    `<li class="arrival ${kind}" id="arrival-${h(row.arrival.id)}">${did(row)}<div class="who"><h3>${h(row.arrival.guestName)}${row.arrival.isDemo ? ` <small>${h(t("desk.sample"))}</small>` : ""}</h3><p>${state}</p></div>${does ? `<div class="do">${does}</div>` : ""}${cases ? `<ul class="cases">${cases}</ul>` : ""}${extra ? `<div class="extra">${extra}</div>` : ""}</li>`;

  const unasked = (row: DeskRow, askedFor: boolean) =>
    unaskedCards(
      row.unasked.filter((topic) => row.help.includes(topic.id) === askedFor),
      `/rules/${b.id}?from=desk`,
    );
  const why = (row: DeskRow) => {
    const topics = listed(row.help.filter(Boolean).map(topicInSentence)),
      reasons = contacts(row).map((i) => (i.place.place === "contact" ? i.place.reason : ""));
    if (row.help.length) return topics ? t("desk.why.help", { topics }) : t("desk.why.help.any");
    return row.blank
      ? t("desk.why.blank")
      : t(
          reasons.includes("changed")
            ? "desk.why.changed"
            : reasons.includes("arrange") || row.unasked.length
              ? "desk.why.arrange"
              : "desk.why.costly",
        );
  };
  const show = (row: DeskRow): string => {
    const { messageSentAt: sent, settledAt, outcome } = row.actions,
      undo = button(row, "undo", t("desk.undo"), "plain"),
      rest = row.issues.filter((i) => i.place.place !== "contact" && !i.knew);
    if (settledAt)
      return line(
        row,
        "line done",
        h(
          t(
            outcome === "arranged" ? "desk.arrangedby" : outcome === "not_about" ? "desk.notaboutby" : "desk.settledby",
            { time: time(settledAt) },
          ),
        ),
        copy(row, t("desk.copy")) + form(row, undo),
        "",
        message(row),
      );
    if (row.state === "contact") {
      const asked = row.help.map((id) => row.attempt!.stay?.[id]?.says),
        stay = row.stay.filter((says) => sent || !asked.includes(says));
      const gone = contacts(row).some((i) => i.gone.length),
        state = `${outcome === "reopened" ? `<mark>${h(t("desk.new"))}</mark> ` : ""}<strong>${h(sent ? t("desk.sentby", { time: time(sent) }) : why(row))}</strong>${stay.length ? `<br><span class="quiet">${h(stay.join(" · "))}</span>` : ""}${gone ? `<br>${h(t(row.message ? "desk.partmessage" : "desk.nomessage"))}` : ""}`;
      return line(
        row,
        "card",
        state,
        copy(row, t("desk.copy"), sent ? "" : "main") +
          form(
            row,
            (sent ? "" : button(row, "sent", t("desk.sent"))) +
              button(row, "arranged", t("desk.arranged"), sent ? "main" : "") +
              button(row, "not_about", t("desk.notabout")) +
              (sent ? undo : ""),
          ),
        // What the guest asked for stands first.
        unasked(row, true) + (row.blank ? "" : topicCards(contacts(row))) + unasked(row, false),
        message(row) + (row.blank ? "" : fold(rest)),
      );
    }
    if (row.state === "none") {
      return line(
        row,
        "line",
        h(sent ? t("desk.sentby.none", { time: time(sent) }) : t(row.attempt ? "desk.started" : "desk.state.none")),
        copy(row, t("desk.copy")) + form(row, sent ? undo : button(row, "sent", t("desk.sent"))),
        "",
        message(row),
      );
    }
    if (row.state === "tell")
      return line(
        row,
        "line",
        "",
        copy(row, t("desk.copy")),
        topicCards(row.issues.filter((i) => i.place.place === "tell")),
        message(row),
      );
    return line(row, "line", h(row.state === "quiet" ? t("desk.quiet", { says: row.stay.join(", ") }) : ""));
  };
  const group = (list: DeskRow[], label: "desk.without" | "desk.tell" | "desk.nothing") =>
    list.length
      ? `<details class="nothing"${holds(list)}><summary>${h(t(label, { x: list.length }))}</summary><ul>${list.map(show).join("")}</ul></details>`
      : "";
  const day = (date: string) => {
    const here = recent.filter((r) => r.arrival.arrivalDate === date).sort((a, c) => rank(a) - rank(c)),
      name = when.day(date),
      full = when.date(date);
    const open = here.filter((r) => r.state === "contact"),
      quiet = here.filter((r) => r.state === "quiet"),
      folds =
        group(
          here.filter((r) => r.state === "none"),
          "desk.without",
        ) +
        group(
          here.filter((r) => r.state === "tell"),
          "desk.tell",
        ) +
        group(
          here.filter((r) => r.state === "ok"),
          "desk.nothing",
        );
    return `<section class="day"><h2>${h(name)}${name === full ? "" : ` <span>${h(full)}</span>`}</h2>${open.length + quiet.length ? `<ul>${[...open, ...quiet].map(show).join("")}</ul>` : ""}${folds && `<div class="folds">${folds}</div>`}</section>`;
  };

  const dates = unique(rows.map((r) => r.arrival.arrivalDate)).sort(),
    soon = dates.filter((d) => d <= when.soon),
    later = dates.filter((d) => d > when.soon);
  // Somebody who was due yesterday may still be on the way. Whoever came before that stands in a closed group.
  const pastDates = unique(recent.filter(isPast).map((r) => r.arrival.arrivalDate))
      .sort()
      .reverse(),
    earlier = pastDates.filter((d) => d !== when.yesterday),
    gone = recent.filter((r) => earlier.includes(r.arrival.arrivalDate));
  const near = rows.filter((r) => r.arrival.arrivalDate <= when.soon),
    far = rows.filter((r) => r.arrival.arrivalDate > when.soon);
  const isContact = (r: DeskRow) => r.state === "contact" && !closed(r),
    needs = (r: DeskRow) => (isContact(r) || r.state === "none") && !r.actions.messageSentAt;
  const count = {
    a: near.filter((r) => isContact(r) && needs(r)).length,
    w: near.filter((r) => isContact(r) && !needs(r)).length,
    y: recent.filter((r) => r.arrival.arrivalDate === when.yesterday && isContact(r)).length,
    n: near.filter((r) => r.state === "none" && needs(r)).length,
  };
  const summary =
    [
      count.a && t("desk.sum.contact", count),
      count.w && t("desk.sum.waiting", count),
      count.y && t("desk.sum.past", count),
      count.n && t("desk.sum.none", count),
    ]
      .filter(Boolean)
      .join(", ") || t("desk.sum.clear");

  const told = recent.filter((r) => r.issues.some((i) => i.gone.length)).length,
    unread = recent.find((r) => r.rules.unreadSince)?.rules,
    changed = recent.some((r) => r.rules.changed),
    paused = recent.some((r) => r.quizPaused && r.quiz),
    none = recent.some((r) => r.quizPaused && !r.quiz);
  const notices = [
    unread &&
      t("desk.unread", { since: readAt(unread.unreadSince!, b.timeZone), read: readAt(unread.readAt!, b.timeZone) }),
    (changed || paused) &&
      [
        told === 1 ? t("desk.changed.one") : told ? t("desk.changed.some", { c: told }) : t("desk.changed.none"),
        paused && t("desk.paused"),
      ]
        .filter(Boolean)
        .join(" "),
    none && t("desk.noquiz"),
  ]
    .filter(Boolean)
    .map(
      (text, i, all) =>
        `<p class="notice">${h(text)}${i === all.length - 1 ? ` <a href="/rules/${h(b.id)}?from=desk">${h(t("desk.rules"))}</a>` : ""}</p>`,
    )
    .join("");
  return staffPage(
    b.id,
    "desk",
    t("desk.title", { building: b.name }),
    rows.length || count.y ? summary : t("desk.empty"),
    `${notices}${rows.length && !soon.length ? `<p class="calm">${h(t("desk.soon.none", { d: config.soonDays }))}</p>` : ""}${soon
      .filter((d) => d === when.today)
      .map(day)
      .join("")}${pastDates.includes(when.yesterday) ? day(when.yesterday) : ""}${soon
      .filter((d) => d > when.today)
      .map(day)
      .join(
        "",
      )}${later.length ? `<details class="later"${holds(far)}><summary>${h(t("desk.later", { l: far.length }))}</summary>${later.map(day).join("")}</details>` : ""}${earlier.length ? `<details class="later"${holds(gone)}><summary>${h(t("desk.earlier", { d: config.pastDays, n: gone.length }))}</summary>${earlier.map(day).join("")}</details>` : ""}<p id="copy-status" role="status" data-copied="${h(t("desk.copied"))}" data-next="${h(t("desk.copy.next"))}" data-failed="${h(t("desk.copy.failed"))}"></p>`,
  );
}

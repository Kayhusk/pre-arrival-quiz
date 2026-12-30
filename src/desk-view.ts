import { config, getBuilding } from "./config.ts";
import { listed, t } from "./text.ts";
import { h } from "./view-common.ts";
import { subjectImage, subjectName, topicInSentence } from "./subjects.ts";
import { addDays, dayInZone, readAt } from "./dates.ts";
import { clock, hidden, rule, staffPage, unique } from "./staff-common.ts";
import { requestId } from "./idempotency.ts";
import type { DeskRow, Issue, Unasked } from "./model.ts";
import { changesPanel, pendingUpdates } from "./updates-view.ts";
import { changeHeading } from "./store-updates.ts";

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
        const same = issue.works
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
        return `<div class="believed">${thoughts}${says.map(rule).join("")}${issue.works && !issue.knew ? `<p class="read">${h(t("desk.works"))}</p>` : ""}</div>`;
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

type Just = { guest: string; did: string; update?: boolean };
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
  const updates = changesPanel(buildingId, allRows, now, just);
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
    `<form method="post" action="/desk/actions">${hidden("requestId", requestId())}${hidden("revision", row.actions.revision)}${hidden("buildingId", b.id)}${hidden("arrivalId", row.arrival.id)}${hidden("attemptId", row.attempt?.submittedAt ? row.attempt.id : "")}${hidden("pageHash", row.updates?.copy.pageHash ?? "")}${hidden("messageKind", row.updates?.copy.kind ?? "")}${hidden("draftId", row.updates?.copy.draftId ?? "")}${buttons}</form>`;
  const copy = (row: DeskRow, label: string, style = "") =>
    row.message && !pendingUpdates(row).length
      ? `<button type="button"${style && ` class="${style}"`} data-copy="m-${h(row.arrival.id)}" data-draft-id="${h(row.updates?.copy.pageHash ? (row.updates.copy.draftId ?? "") : "")}" ${named(row, label)} hidden>${h(label)}</button>`
      : "";
  /** The whole message is visible: the field grows with its text, and where a browser can't do that, the rows are estimated for a phone. */
  const message = (row: DeskRow) => {
    if (!row.message || pendingUpdates(row).length) return "";
    const text = row.message.replaceAll(/(?<=\s)\/(guest|rules)\//g, `${origin}/$1/`);
    const lines = text
      .split("\n")
      .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / config.messageLineLength)), 1);
    return `<details><summary>${h(t("desk.show"))}</summary><textarea class="field message" id="m-${h(row.arrival.id)}" rows="${lines}" readonly aria-label="${h(t("desk.message", { name: row.arrival.guestName }))}">${h(text)}</textarea></details>`;
  };
  const fold = (issues: Issue[], label: "desk.more" | "desk.missedrules" = "desk.more") =>
    issues.length
      ? `<details><summary>${h(t(label, { x: issues.length }))}</summary><ul class="cases">${topicCards(issues)}</ul></details>`
      : "";
  const did = ({ arrival, actions }: DeskRow) => {
    if (arrival.id !== just.guest) return "";
    // The address stays in the browser: it must not claim something that has been undone since.
    const still = {
      sent: !!actions.messageSentAt,
      arranged: actions.outcome === "arranged",
      not_about: actions.outcome === "not_about",
      undo: true,
      changed: true,
    };
    const key = just.did as keyof typeof still;
    return Object.hasOwn(still, key) && still[key] ? `<p class="did" tabindex="-1">${h(t(`desk.did.${key}`))}</p>` : "";
  };
  const holds = (list: DeskRow[]) => (list.some((r) => did(r)) ? " open" : "");
  const sample = (row: DeskRow) => (row.arrival.isDemo ? ` <small>${h(t("desk.sample"))}</small>` : "");
  const updateLink = (row: DeskRow) =>
    pendingUpdates(row).length
      ? `<a class="update-link" href="#update-${h(row.arrival.id)}">${h(new Set(pendingUpdates(row).map(changeHeading)).size === 1 ? t("updates.pending.topic", { topic: changeHeading(pendingUpdates(row)[0]) }) : t("updates.pending.many"))}</a>`
      : "";
  const line = (row: DeskRow, kind: string, state: string, does = "", cases = "", extra = "") =>
    `<li class="arrival ${kind}" id="arrival-${h(row.arrival.id)}">${did(row)}<div class="who"><h3>${h(row.arrival.guestName)}${sample(row)}</h3><div class="desk-state">${state}</div></div>${does || pendingUpdates(row).length ? `<div class="do">${updateLink(row)}${does}</div>` : ""}${cases ? `<ul class="cases">${cases}</ul>` : ""}<div class="extra">${extra}</div></li>`;

  const unasked = (row: DeskRow, askedFor: boolean) =>
    unaskedCards(
      row.unasked.filter((topic) => row.help.includes(topic.id) === askedFor),
      `/rules/${b.id}?from=desk`,
    );
  const why = (row: DeskRow) => {
    const topics = listed(row.help.filter(Boolean).map(topicInSentence)),
      reasons = contacts(row).map((i) => (i.place.place === "contact" ? i.place.reason : ""));
    if (row.help.length)
      return !topics
        ? t("desk.why.help.any")
        : t(row.help.includes("") ? "desk.why.help.both" : "desk.why.help", { topics });
    return row.blank
      ? t("desk.why.blank")
      : t(reasons.includes("arrange") || row.unasked.length ? "desk.why.arrange" : "desk.why.costly");
  };
  /** Whoever comes today or tomorrow and still needs something never stands behind a closed fold. */
  const soonest = (row: DeskRow) => [when.today, addDays(when.today, 1)].includes(row.arrival.arrivalDate);
  /** Brings something that has to be arranged and knows the rule, or arrives outside check-in hours. It stays in sight on every day, also when there is something to tell. */
  const arranges = (row: DeskRow) => row.arrange !== "";
  const open = (row: DeskRow) => row.state === "contact" || (row.state === "none" && soonest(row));
  /** What a guest left out of "Your stay" or isn't sure about. */
  const unsaid = ({ unsaid: { skipped, unsure, all } }: DeskRow) => {
    const about = (says: string[]) => ({
      topics: listed(says.map((text) => text.charAt(0).toLowerCase() + text.slice(1))),
    });
    return [
      skipped.length && (all ? t("desk.unsaid.all") : t("desk.unsaid", about(skipped))),
      unsure.length && t("desk.unsure.stay", about(unsure)),
    ]
      .filter(Boolean)
      .join(" ");
  };
  /** One line for a guest nothing depends on: who, and what it is about. The rest is one press away. */
  const brief = (row: DeskRow, about: string, more: string) =>
    `<li class="arrival brief" id="arrival-${h(row.arrival.id)}">${did(row)}<details${did(row) && " open"}><summary><h3>${h(row.arrival.guestName)}${sample(row)}</h3> <span>${h(about)}</span></summary>${more}</details></li>`;
  const show = (row: DeskRow): string => {
    const mark = row.updates?.history.find(
      (entry) =>
        !entry.undoneAt &&
        (!row.attempt?.submittedAt || entry.kind !== "invite") &&
        (row.actions.settledAt || ["message", "invite"].includes(entry.kind)),
    );
    const delivery = (kind: string) => ["message", "invite"].includes(kind);
    const status = (text: string, sent: boolean) =>
      `<div class="mark-row"><span>${h(text)}</span>${mark && delivery(mark.kind) === sent ? form(row, button(row, "undo", t(sent ? "desk.undo.send" : "desk.undo"), "plain")) : ""}</div>`;
    const { messageSentAt: recordedSent, settledAt, outcome } = row.actions,
      sent = outcome === "reopened" ? null : recordedSent,
      rest = row.issues.filter((i) => i.place.place !== "contact" && !i.knew),
      open = unsaid(row),
      quietly = (text: string) => (text ? `<br><span class="quiet">${h(text)}</span>` : ""),
      minor = row.issues.filter((i) => i.place.place === "tell"),
      told = recordedSent
        ? status(
            t(row.state === "contact" && sent && !settledAt ? "desk.sentby" : "desk.sentby.none", {
              time: time(recordedSent),
            }),
            true,
          )
        : "",
      send =
        copy(row, t("desk.copy"), !sent && soonest(row) ? "main" : "") +
        form(row, sent || pendingUpdates(row).length ? "" : button(row, "sent", t("desk.sent")));
    if (settledAt)
      return line(
        row,
        "line done",
        status(
          t(
            outcome === "arranged" ? "desk.arrangedby" : outcome === "not_about" ? "desk.notaboutby" : "desk.settledby",
            { time: time(settledAt) },
          ),
          false,
        ) +
          (row.updates?.arrangementNeedsCheck ? `<p>${h(t("updates.arrangement.check"))}</p>` : "") +
          (mark && delivery(mark.kind) ? status(t("desk.sentby.none", { time: time(mark.recordedAt!) }), true) : ""),
        copy(row, t("desk.copy")) +
          (row.updates?.arrangementNeedsCheck ? form(row, button(row, "arranged", t("desk.arranged"))) : ""),
        "",
        message(row),
      );
    if (row.state === "contact") {
      const stay = row.stay;
      const state = `${outcome === "reopened" ? `<mark>${h(t("desk.new"))}</mark> ` : ""}<strong>${h(why(row))}</strong>${quietly(stay.join(" · "))}${quietly(open)}${told}`;
      return line(
        row,
        "card",
        state,
        copy(row, t("desk.copy"), sent ? "" : "main") +
          form(
            row,
            (sent || pendingUpdates(row).length ? "" : button(row, "sent", t("desk.sent"))) +
              button(row, "arranged", t("desk.arranged"), sent || pendingUpdates(row).length ? "main" : "") +
              button(row, "not_about", t("desk.notabout")),
          ),
        // What the guest asked for stands first.
        unasked(row, true) + (row.blank ? "" : topicCards(contacts(row))) + unasked(row, false),
        message(row) + (row.blank ? "" : fold(rest)),
      );
    }
    if (row.state === "none") {
      return line(
        row,
        soonest(row) ? "card" : "line",
        `<strong>${h(t(row.attempt ? "desk.started" : "desk.state.none"))}</strong>${told}`,
        send,
        "",
        message(row),
      );
    }
    if (row.state === "quiet" || (row.state === "tell" && arranges(row)))
      return line(
        row,
        "line",
        `${h(row.stay.join(" · "))}${row.arrange === "open" || minor.length ? "" : quietly(t(row.arrange === "works" ? "desk.quiet.works" : "desk.quiet"))}${quietly(open)}${told}`,
        copy(row, t("desk.copy")) +
          (minor.length
            ? form(row, !sent && !pendingUpdates(row).length ? button(row, "sent", t("desk.sent")) : "")
            : "") +
          form(row, button(row, "arranged", t("desk.arranged"))),
        "",
        message(row) + fold(minor, "desk.missedrules"),
      );
    if (row.state === "tell" || row.state === "ask") {
      const unknown = isPast(row) ? "" : open,
        about = [unique(minor.map((i) => subjectName(i.question))).join(", "), unknown].filter(Boolean).join(". ");
      return brief(
        row,
        about,
        `${told}<div class="do">${updateLink(row)}${send}</div>${row.stay.length ? `<p class="quiet">${h(row.stay.join(" · "))}</p>` : ""}${minor.length ? `<ul class="cases">${topicCards(minor)}</ul>` : ""}${message(row)}`,
      );
    }
    return line(row, "line", h(row.stay.join(" · ")) + told);
  };
  const group = (list: DeskRow[], label: "desk.without" | "desk.tell" | "desk.asks" | "desk.nothing") =>
    list.length
      ? `<details class="nothing"${holds(list)}><summary>${h(t(label, { x: list.length }))}</summary><ul>${list.map(show).join("")}</ul></details>`
      : "";
  /** Under a heading and in sight. */
  const titled = (list: DeskRow[], label: "desk.arrange" | "desk.ask" | "desk.why.tell" | "updates.pending.many") =>
    list.length ? `<div class="arrange"><p>${h(t(label))}</p><ul>${list.map(show).join("")}</ul></div>` : "";
  const day = (date: string) => {
    const here = recent.filter((r) => r.arrival.arrivalDate === date).sort((a, c) => rank(a) - rank(c)),
      name = when.day(date),
      full = when.date(date);
    const shown = (...states: string[]) =>
        states.flatMap((state) => here.filter((r) => r.state === state && open(r))).map(show),
      first = shown("contact", "none"),
      arrange = here.filter((r) => r.state === "quiet" || (r.state === "tell" && arranges(r))),
      tell = here.filter((r) => r.state === "tell" && !arranges(r)),
      ask = here.filter((r) => r.state === "ask"),
      inSight = here.some(soonest),
      folds =
        group(
          here.filter((r) => r.state === "none" && !open(r)),
          "desk.without",
        ) +
        group(inSight ? [] : ask, "desk.asks") +
        group(inSight ? [] : tell, "desk.tell") +
        group(
          here.filter((r) => r.state === "ok" && !pendingUpdates(r).length),
          "desk.nothing",
        );
    return `<section class="day"><h2>${h(name)}${name === full ? "" : ` <span>${h(full)}</span>`}</h2>${first.length ? `<ul>${first.join("")}</ul>` : ""}${titled(arrange, "desk.arrange")}${inSight ? titled(ask, "desk.ask") + titled(tell, "desk.why.tell") : ""}${titled(
      here.filter((r) => r.state === "ok" && pendingUpdates(r).length),
      "updates.pending.many",
    )}${folds && `<div class="folds">${folds}</div>`}</section>`;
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
    needs = (r: DeskRow) => isContact(r) && (!r.actions.messageSentAt || r.actions.outcome === "reopened");
  const count = {
    a: near.filter(needs).length,
    r: near.filter((r) => ["quiet", "tell"].includes(r.state) && arranges(r) && !closed(r)).length,
    w: near.filter((r) => isContact(r) && !needs(r)).length,
    y: recent.filter((r) => r.arrival.arrivalDate === when.yesterday && isContact(r)).length,
    n: near.filter((r) => r.state === "none").length,
  };
  const summary =
    [
      count.a && t("desk.sum.contact", count),
      count.r && t("desk.sum.arrange", count),
      count.w && t("desk.sum.waiting", count),
      count.y && t("desk.sum.past", count),
      count.n && t("desk.sum.none", count),
      updates.count && t(updates.count === 1 ? "updates.one" : "updates.many", { n: updates.count }),
    ]
      .filter(Boolean)
      .join(", ") || t("desk.sum.clear");

  const unread = recent.find((r) => r.rules.unreadSince)?.rules,
    paused = recent.some((r) => r.quizPaused && r.quiz),
    none = recent.some((r) => r.quizPaused && !r.quiz);
  const notices = [
    unread && t(unread.updatesHeld ? "updates.held" : "desk.unread", { read: readAt(unread.readAt!, b.timeZone) }),
    paused && t("desk.paused"),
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
    `<p class="quiet">${h(t("desk.older.check", { d: config.pastDays }))}</p>${notices}${updates.html}${rows.length && !soon.length ? `<p class="calm">${h(t("desk.soon.none", { d: config.soonDays }))}</p>` : ""}${soon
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

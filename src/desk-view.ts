import { config, getBuilding } from "./config.ts";
import { listed, t } from "./text.ts";
import { h } from "./view-common.ts";
import { subjectImage, subjectName, topicInSentence } from "./subjects.ts";
import { dayInZone, readAt } from "./dates.ts";
import { clock, hidden, rule, staffPage, unique } from "./staff-common.ts";
import { requestId } from "./idempotency.ts";
import type { DeskRow, Issue, Unasked } from "./model.ts";
import { changesPanel, marked, pendingUpdates } from "./updates-view.ts";
import { changeHeading, type Review } from "./store-updates.ts";
import { pageRules, ruleKey } from "./rule-changes.ts";
import type { PageCheck } from "./page-checks.ts";

/** The guest's answer stays in its original words, with today's rule below it. */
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

function topicCards(issues: Issue[], row: DeskRow) {
  return unique(issues.map((i) => subjectName(i.question)))
    .map((name) => {
      const here = issues.filter((i) => subjectName(i.question) === name),
        blocks: Issue[][] = [];
      for (const issue of here) {
        const same =
          !issue.works &&
          blocks.find(([first]) => issue.says.length && issue.says.every((says) => first.says.includes(says)));
        if (same) same.push(issue);
        else blocks.push([issue]);
      }
      const told = new Set<string>();
      const block = (all: Issue[]) => {
        const [issue] = all,
          fresh = issue.says.filter((says) => !told.has(says)),
          says = fresh.length ? fresh : issue.says;
        says.forEach((sentence) => told.add(sentence));
        const current = (sentence: string) => {
          const change = pendingUpdates(row).find((c) => ruleKey(c.after).includes(ruleKey(sentence)));
          if (!change) return rule(sentence);
          const was = change.unit.before.split("\n"),
            now = change.unit.after.split("\n");
          const index = now.indexOf(ruleKey(sentence));
          const before =
            index >= 0 && was.length === now.length
              ? pageRules(change.before).find((s) => s.key === was[index])?.text
              : undefined;
          return marked(sentence, before ?? change.before);
        };
        return `<div class="believed">${unique(all.map((i) => `<p class="belief${i.knew ? " knew" : ""}">${h(belief(i))}</p>`)).join("")}${says.map(current).join("")}${issue.works && !issue.knew ? `<p class="read">${h(t("desk.works"))}</p>` : ""}</div>`;
      };
      return `<li><h4>${subjectImage(here[0].question, 28)}${h(name)}</h4>${blocks.map(block).join("")}</li>`;
    })
    .join("");
}

const unaskedCards = (topics: Unasked[], page: string) =>
  topics
    .map(
      ({ id, rules, part, works }) =>
        `<li><h4>${subjectImage({ topics: [id], quotes: [] }, 28)}${h(subjectName({ topics: [id], quotes: [] }))}</h4><div class="believed unasked"><p class="belief knew">${h(t("desk.unasked"))}</p>${rules.map(rule).join("") || `<p><a class="rules-link" href="${h(page)}${part && `#${h(part)}`}">${h(t("desk.rules"))}</a></p>`}${works ? `<p class="read">${h(t("desk.works"))}</p>` : ""}</div></li>`,
    )
    .join("");

type Just = { guest: string; did: string; update?: boolean; review?: boolean; change?: string };

export function deskPage(
  buildingId: string,
  allRows: DeskRow[],
  origin: string,
  now = new Date(),
  just: Just = { guest: "", did: "" },
  reviews: Review[] = [],
  checks?: PageCheck[],
) {
  const b = getBuilding(buildingId),
    when = clock(b.timeZone, now);
  const recent = allRows.filter((row) => row.arrival.arrivalDate >= when.since);
  const updates = changesPanel(buildingId, recent, now, just, reviews, checks);
  const ready = (row: DeskRow) => !!row.message && row.messageState !== "held";
  const held = (row: DeskRow) => row.messageState === "held";
  const time = (at: string) =>
    dayInZone(b.timeZone, new Date(at)) === when.today
      ? when.time(at)
      : `${when.time(at)}, ${when.date(dayInZone(b.timeZone, new Date(at)))}`;
  const button = (row: DeskRow, state: string, label: string, style = "") =>
    `<button${style ? ` class="${style}"` : ""} name="state" value="${state}" aria-label="${h(t("desk.for", { label, name: row.arrival.guestName }))}">${h(label)}</button>`;
  const form = (row: DeskRow, buttons: string) =>
    `<form method="post" action="/desk/actions" data-guest="${h(row.arrival.guestName)}" data-confirm="${h(t("desk.confirm", { name: row.arrival.guestName }))}" data-confirm-older="${h(t("desk.confirm.older", { name: row.arrival.guestName, time: row.actions.messageSentAt ? time(row.actions.messageSentAt) : "" }))}" data-last-sent="${h(row.actions.messageSentAt ?? "")}">${hidden("requestId", requestId())}${hidden("revision", row.actions.revision)}${hidden("buildingId", b.id)}${hidden("arrivalId", row.arrival.id)}${hidden("attemptId", row.attempt?.submittedAt ? row.attempt.id : "")}${hidden("pageHash", row.updates?.copy.pageHash ?? "")}${hidden("messageKind", row.updates?.copy.kind ?? "")}${hidden("draftId", row.updates?.copy.draftId ?? "")}${buttons}</form>`;
  const copy = (row: DeskRow) =>
    `<button type="button" class="main" data-copy="m-${h(row.arrival.id)}" data-draft-id="${h(row.updates?.copy.pageHash ? (row.updates.copy.draftId ?? "") : "")}" aria-label="${h(t("desk.for", { label: t("desk.copy"), name: row.arrival.guestName }))}" hidden>${h(t("desk.copy"))}</button>`;
  const message = (row: DeskRow) => {
    const text = row.message.replaceAll(/(?<=\s)\/(guest|rules)\//g, `${origin}/$1/`);
    const lines = text
      .split("\n")
      .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / config.messageLineLength)), 1);
    return `<details class="guest-message"><summary>${h(t("desk.show"))}</summary><textarea class="field message" id="m-${h(row.arrival.id)}" rows="${lines}" readonly aria-label="${h(t("desk.message", { name: row.arrival.guestName }))}">${h(text)}</textarea></details>`;
  };
  const did = (row: DeskRow) => {
    if (row.arrival.id !== just.guest) return "";
    const still = {
      sent:
        !!row.actions.messageSentAt && !pendingUpdates(row).length && !held(row) && row.actions.outcome !== "reopened",
      arranged: row.actions.outcome === "arranged",
      not_about: row.actions.outcome === "not_about",
      undo: true,
      changed: true,
      unread: true,
    };
    const key = just.did as keyof typeof still;
    return Object.hasOwn(still, key) && still[key]
      ? `<p class="did" role="status" tabindex="-1">${h(t(`desk.did.${key}`))}</p>`
      : "";
  };
  const unsaid = (row: DeskRow) => {
    const { skipped, unsure, all } = row.unsaid;
    const about = (says: string[]) => ({
      topics: listed(says.map((text) => text.charAt(0).toLowerCase() + text.slice(1))),
    });
    return [
      skipped.length ? (all ? t("desk.unsaid.all") : t("desk.unsaid", about(skipped))) : "",
      unsure.length ? t("desk.unsure.stay", about(unsure)) : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const why = (row: DeskRow) => {
    if (row.help.length) {
      const topics = listed(row.help.filter(Boolean).map(topicInSentence));
      return !topics
        ? t("desk.why.help.any")
        : t(row.help.includes("") ? "desk.why.help.both" : "desk.why.help", { topics });
    }
    if (row.blank) return t("desk.why.blank");
    const arranging =
      row.unasked.length || row.issues.some((i) => i.place.place === "contact" && i.place.reason === "arrange");
    return t(arranging ? "desk.why.arrange" : "desk.why.costly");
  };
  const show = (row: DeskRow) => {
    const { arrival, actions } = row,
      due = pendingUpdates(row),
      active = ready(row),
      waiting = held(row);
    const contacts = row.issues.filter((i) => i.place.place === "contact");
    const rest = row.issues.filter((i) => i.place.place !== "contact" && !i.knew);
    const quiet = (text: string) => (text ? `<p class="quiet">${h(text)}</p>` : "");
    const mark = row.updates?.history.find(
      (entry) =>
        !entry.undoneAt &&
        (!row.attempt?.submittedAt || entry.kind !== "invite") &&
        (actions.settledAt || ["message", "invite"].includes(entry.kind)),
    );
    const undo = mark
      ? form(
          row,
          button(row, "undo", t(["message", "invite"].includes(mark.kind) ? "desk.undo.send" : "desk.undo"), "plain"),
        )
      : "";
    const undoSend = mark && ["message", "invite"].includes(mark.kind) ? undo : "";
    const previous = actions.messageSentAt
      ? due.length && row.updates?.baselineHash
        ? `<div class="mark-row"><span class="quiet">${h(t("desk.previous", { time: time(actions.messageSentAt) }))}</span>${undoSend}</div>`
        : `<div class="mark-row"><span>${h(t(active || waiting ? "desk.previous.message" : row.state === "contact" && !actions.settledAt ? "desk.sentby" : "desk.sentby.none", { time: time(actions.messageSentAt) }))}</span>${undoSend}</div>`
      : "";
    const state = due.length
      ? t("desk.update.due", { topics: unique(due.map(changeHeading)).join(", ") })
      : !row.attempt && row.quizPaused
        ? t("desk.paused.state")
        : actions.settledAt
          ? t(
              actions.outcome === "arranged"
                ? "desk.arrangedby"
                : actions.outcome === "not_about"
                  ? "desk.notaboutby"
                  : "desk.settledby",
              { time: time(actions.settledAt) },
            )
          : row.state === "contact"
            ? why(row)
            : row.state === "none"
              ? t(row.attempt ? "desk.started" : "desk.state.none")
              : row.state === "quiet"
                ? t(
                    row.arrange === "open"
                      ? "desk.why.arrange"
                      : row.arrange === "works"
                        ? "desk.quiet.works"
                        : "desk.quiet",
                  )
                : row.state === "tell"
                  ? t("desk.why.tell")
                  : row.state === "ask"
                    ? t("desk.ask")
                    : "";
    const actionsHtml = active
      ? `${copy(row)}${form(row, button(row, "sent", t("desk.sent")))}`
      : waiting
        ? `<p class="held-message"><a href="/desk?building=${h(b.id)}&review=1#rule-questions">${h(t((!actions.messageSentAt && row.state !== "ok") || due.length || row.updates?.changes.some((change) => change.blockedBy?.length) ? "desk.held" : "desk.pending.rule"))}</a></p>`
        : "";
    const arranged = row.state === "contact" || row.arrange || actions.settledAt || row.updates?.arrangementNeedsCheck;
    const resolve =
      actions.settledAt && !row.updates?.arrangementNeedsCheck
        ? undoSend
          ? ""
          : undo
        : arranged || due.length
          ? form(
              row,
              button(row, "arranged", t("desk.arranged"), active || waiting ? "plain" : "main") +
                button(row, "not_about", t("desk.notabout"), "plain"),
            )
          : "";
    const unasked = (asked: boolean) =>
      unaskedCards(
        row.unasked.filter((topic) => row.help.includes(topic.id) === asked),
        `/rules/${b.id}?from=desk`,
      );
    const cases = unasked(true) + (row.blank ? "" : topicCards(contacts, row)) + unasked(false);
    const more = rest.length
      ? `<details><summary>${h(t("desk.more", { x: rest.length }))}</summary><ul class="cases">${topicCards(rest, row)}</ul></details>`
      : "";
    const newHelp = actions.outcome === "reopened" ? `<mark>${h(t("desk.new"))}</mark> ` : "";
    const settled =
      due.length && actions.settledAt
        ? quiet(
            t(
              actions.outcome === "arranged"
                ? "desk.arrangedby"
                : actions.outcome === "not_about"
                  ? "desk.notaboutby"
                  : "desk.settledby",
              { time: time(actions.settledAt) },
            ),
          )
        : "";
    const body = `${did(row)}<div class="who"><h3>${h(arrival.guestName)}${arrival.isDemo ? ` <small>${h(t("desk.sample"))}</small>` : ""}</h3><div class="desk-state">${newHelp}${state ? `<strong>${h(state)}</strong>` : ""}${settled}${due.length ? (row.state === "contact" ? quiet(why(row)) : row.arrange ? quiet(t("desk.why.arrange")) : "") : ""}${!row.attempt && row.quizPaused ? quiet(t(row.quiz ? "desk.paused.reason" : "desk.noquiz")) : ""}${quiet(row.stay.join(" · "))}${arrival.arrivalDate >= when.today ? quiet(unsaid(row)) : ""}${previous}${row.updates?.arrangementNeedsCheck ? `<p>${h(t("updates.arrangement.check"))}</p>` : ""}</div></div>${actionsHtml ? `<div class="do">${actionsHtml}</div>` : ""}${cases ? `<ul class="cases">${cases}</ul>` : ""}${active ? `<div class="extra">${message(row)}</div>` : ""}${more ? `<div class="extra">${more}</div>` : ""}${resolve ? `<div class="resolve do">${resolve}</div>` : ""}`;
    const inSight = active || waiting || row.state === "contact" || !!row.arrange || arrival.id === just.guest;
    return inSight
      ? `<li class="arrival card" id="arrival-${h(arrival.id)}">${body}</li>`
      : `<li class="arrival brief" id="arrival-${h(arrival.id)}"><details><summary><h3>${h(arrival.guestName)}</h3> <span>${h(state || row.stay.join(" · "))}</span></summary>${body}</details></li>`;
  };
  const day = (date: string, list: DeskRow[]) =>
    `<section class="day"><h2>${h(when.day(date))}${when.day(date) === when.date(date) ? "" : ` <span>${h(when.date(date))}</span>`}</h2><ul>${list
      .toSorted(
        (a, b) =>
          Number(!a.help.length) - Number(!b.help.length) ||
          Number(!(ready(a) || held(a))) - Number(!(ready(b) || held(b))),
      )
      .map(show)
      .join("")}</ul></section>`;
  const pastDue = recent.filter((row) => row.arrival.arrivalDate < when.today && (ready(row) || held(row)));
  const other = recent.filter((row) => !pastDue.includes(row));
  const futureDates = unique(
    other.filter((row) => row.arrival.arrivalDate > when.today).map((row) => row.arrival.arrivalDate),
  ).sort();
  const pastDates = unique(
    other.filter((row) => row.arrival.arrivalDate < when.today).map((row) => row.arrival.arrivalDate),
  )
    .sort()
    .reverse();
  const on = (date: string) =>
    day(
      date,
      other.filter((row) => row.arrival.arrivalDate === date),
    );
  const guests =
    (other.some((row) => row.arrival.arrivalDate === when.today) ? on(when.today) : "") +
    (pastDue.length
      ? `<section class="day"><h2>${h(t("updates.past", { d: config.pastDays, n: pastDue.length }))}</h2><p>${h(t("updates.past.note"))}</p><ul>${pastDue.map(show).join("")}</ul></section>`
      : "") +
    pastDates.map(on).join("") +
    futureDates.map(on).join("");
  const unread = recent.find((row) => row.rules.unreadSince)?.rules;
  const notice = unread
    ? `<p class="notice">${h(t(unread.updatesHeld ? "updates.held" : "desk.unread", { read: unread.readAt ? readAt(unread.readAt, b.timeZone) : "" }))} <a href="/rules/${h(b.id)}?from=desk">${h(t("desk.rules"))}</a></p>`
    : "";
  const n = recent.filter(ready).length;
  const summary = updates.pending
    ? t("desk.sum.review")
    : n
      ? t(n === 1 ? "desk.sum.message.one" : "desk.sum.message", { n })
      : t("desk.sum.clear");
  const paused = recent.some((row) => row.quizPaused);
  const dialog = `<dialog id="send-confirm"><form method="dialog"><p id="send-confirm-text"></p><div class="do"><button class="main" value="yes">${h(t("desk.confirm.yes"))}</button><button value="no" autofocus>${h(t("desk.confirm.no"))}</button></div></form></dialog>`;
  return staffPage(
    b.id,
    "desk",
    t("desk.title", { building: b.name }),
    summary,
    `${notice}${updates.notice}${!recent.length ? `<p class="desk-empty">${h(t("desk.empty"))}</p>` : ""}${guests}${paused ? `<p class="quiet desk-limit">${h(t("desk.paused"))}</p>` : ""}<p class="quiet desk-limit">${h(t("desk.older.check", { d: config.pastDays }))}</p>${updates.html}<p id="copy-status" role="status" data-copied="${h(t("desk.copied"))}" data-next="${h(t("desk.copy.next"))}" data-failed="${h(t("desk.copy.failed"))}"></p>${dialog}`,
    n ? `<p class="quiet">${h(t("desk.send.how"))}</p>` : "",
  );
}

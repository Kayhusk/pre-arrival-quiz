import type { DeskRow } from "./model.ts";
import { isDue, ruleKey, sameRule, type RuleChange } from "./rule-changes.ts";
import { config, getBuilding } from "./config.ts";
import { h } from "./view-common.ts";
import { t, listed } from "./text.ts";
import { hidden, rule, clock, unique } from "./staff-common.ts";
import { requestId } from "./idempotency.ts";
import { asksForHelp, helpTopics } from "./message.ts";
import { changeHeading } from "./store-updates.ts";

type Just = { guest: string; did: string; update?: boolean };
type When = ReturnType<typeof clock>;

/** Marks the words between the same beginning and the same end, without interpreting them. */
function marked(text: string, other: string) {
  const words = text.split(/\s+/),
    compared = other.split(/\s+/);
  let first = 0,
    last = words.length,
    end = compared.length;
  while (first < last && first < end && ruleKey(words[first]) === ruleKey(compared[first])) first++;
  while (last > first && end > first && ruleKey(words[last - 1]) === ruleKey(compared[end - 1])) {
    last--;
    end--;
  }
  return `<blockquote class="says">${words.map((word, i) => (i >= first && i < last ? `<mark class="word-change">${h(word)}</mark>` : h(word))).join(" ")}</blockquote>`;
}

export const pendingUpdates = (row: DeskRow) => row.updates?.changes.filter(isDue) ?? [];

/** Who hears of this change, and why the others don't. */
export function changeAudience(change: RuleChange, rows: DeskRow[]) {
  const toTell: DeskRow[] = [],
    leftOut: { row: DeskRow; reasons: string[] }[] = [];
  for (const row of rows) {
    const reasons = whyNot(change, row);
    if (reasons.length) leftOut.push({ row, reasons });
    else toTell.push(row);
  }
  return { toTell, leftOut };
}

function whyNot(change: RuleChange, row: DeskRow) {
  const changes = row.updates?.changes ?? [],
    own = changes.find((candidate) => candidate.id === change.id);
  const omitted = own?.leftOutOfMessage ? [t("updates.left.omitted")] : [];
  if (own?.suppressed) return [...omitted, t("updates.nobody.marked")];
  if (own) return own.excluded.length ? [...omitted, ...own.excluded.map(saidNo)] : [];
  if (!row.updates?.baselineHash) {
    const linkSent =
      row.updates?.history.some((mark) => !mark.undoneAt && mark.kind === "invite") ||
      (!row.attempt?.submittedAt && row.actions.messageSentAt);
    return [t(linkSent ? "updates.left.unknown" : "updates.left.unsent")];
  }
  if (changes.some((candidate) => sameRule(candidate.unit, change.unit))) return [t("updates.left.other")];
  return [t(change.unit.after ? "updates.left.present" : "updates.left.absent")];
}

function saidNo(topicId: string) {
  const labels = {
    parking: "updates.left.parking",
    pets: "updates.left.pets",
    visitors: "updates.left.visitors",
  } as const;
  const label = labels[topicId as keyof typeof labels];
  return label ? t(label) : config.topics.find((topic) => topic.id === topicId)!.name;
}

export function changesPanel(buildingId: string, rows: DeskRow[], now: Date, just: Just) {
  const building = getBuilding(buildingId),
    when = clock(building.timeZone, now),
    recent = rows.filter((row) => row.arrival.arrivalDate >= when.since);
  // Guests with different pages in hand can share a change. It gets one card.
  const changes = new Map<string, RuleChange>();
  for (const { updates } of recent)
    for (const change of [...(updates?.observed ?? []), ...(updates?.changes ?? [])])
      if (!changes.has(change.id)) changes.set(change.id, change);
  const checks = [
      ...new Map(rows.flatMap((row) => row.updates?.pageChecks ?? []).map((check) => [check.id, check])).values(),
    ],
    places = unique(checks.flatMap((check) => check.places)).filter(Boolean),
    checkLine = checks.length
      ? `<div class="page-check"><p>${h(places.length ? t("updates.check.places", { places: places.join(", ") }) : t("updates.check.page"))} <a href="/rules/${h(buildingId)}?from=desk">${h(t("updates.read"))}</a></p><form method="post" action="/desk/page-checks">${hidden("requestId", requestId())}${hidden("buildingId", buildingId)}${hidden("checkIds", JSON.stringify(checks.map((check) => check.id)))}<button class="plain">${h(t("updates.checked"))}</button></form></div>`
      : "";
  if (!changes.size && !checks.length) {
    const answered = just.update && ["sent", "changed"].includes(just.did),
      says = just.did === "changed" ? "desk.did.changed" : "updates.done";
    return {
      count: 0,
      html: answered ? `<p class="updates-status" id="rule-updates" role="status" tabindex="-1">${h(t(says))}</p>` : "",
    };
  }
  const pending = recent.filter((row) => pendingUpdates(row).length).sort(byArrival),
    upcoming = pending.filter((row) => row.arrival.arrivalDate >= when.today),
    past = pending.filter((row) => row.arrival.arrivalDate < when.today);
  const visible = [...changes.values()].filter((change) => tripExclusions(change, recent).length),
    other = [...changes.values()].filter((change) => !visible.includes(change)),
    cards = other.map((change) => changeCard(change, buildingId, recent, when)).join(""),
    note = `<p class="quiet">${h(t("updates.audience.note", { building: building.name }))}</p>`,
    review =
      other.length > 1
        ? `<details class="change-review"${just.did === "audience" ? " open" : ""}><summary>${h(t("updates.review", { n: other.length }))}</summary>${cards}${note}</details>`
        : cards + (other.length ? note : "");
  const count = upcoming.length
    ? `<p>${h(t(upcoming.length === 1 ? "updates.one" : "updates.many", { n: upcoming.length }))}</p>`
    : "";
  const arrived = past.length
    ? `<details><summary>${h(t("updates.past", { d: config.pastDays, n: past.length }))}</summary><p>${h(t("updates.past.note"))}</p>${messageList(past, buildingId, when, just)}</details>`
    : "";
  return {
    count: upcoming.length,
    html: `<section class="rule-updates" id="rule-updates"><h2>${h(t("updates.title"))}</h2>${count}${feedback(rows, pending, just)}${checkLine}${visible.map((change) => changeCard(change, buildingId, recent, when)).join("")}${review}${upcomingMessages(upcoming, buildingId, when, just)}${arrived}</section>`,
  };
}

const byArrival = (a: DeskRow, b: DeskRow) =>
  a.arrival.arrivalDate.localeCompare(b.arrival.arrivalDate) || a.arrival.guestName.localeCompare(b.arrival.guestName);

/** Count only this edit's current trip exclusions, never old copies or a desk choice to tell nobody. */
function tripExclusions(change: RuleChange, rows: DeskRow[]) {
  return rows.flatMap((row) => {
    const own = row.updates?.changes.find((candidate) => candidate.id === change.id);
    return own && !own.suppressed && own.excluded.length ? [own] : [];
  });
}

/** One change: the old and the new text, who hears of it, who doesn't and why, and the two buttons. */
function changeCard(change: RuleChange, buildingId: string, rows: DeskRow[], when: When) {
  const { toTell, leftOut } = changeAudience(change, rows);
  const excluded = tripExclusions(change, rows),
    exclusion = excluded.length
      ? `<p class="trip-exclusions">${h(t("updates.trip.left", { n: excluded.length }))} · ${h(unique(excluded.flatMap((own) => own.excluded.map(saidNo))).join(" · "))}</p>`
      : "";
  // "Tell everybody" isn't the whole truth if the same rule was skipped for guests with an older wording.
  const skippedForSome = rows.some((row) =>
      row.updates?.changes.some((other) => other.suppressed && sameRule(other.unit, change.unit)),
    ),
    pressed = change.decision?.audience === "everybody" && skippedForSome ? undefined : change.decision;
  const button = (audience: "everybody" | "nobody") => {
    const active = pressed?.audience === audience,
      label = active ? "desk.undo" : audience === "everybody" ? "updates.everybody" : "updates.nobody";
    return `<form method="post" action="/desk/audience">${hidden("requestId", requestId())}${hidden("buildingId", buildingId)}${hidden("pageHash", rows[0].updates!.pageHash)}${hidden("changeId", active ? pressed.id : change.id)}<button class="plain" name="state" value="${active ? `undo-${audience}` : audience}">${h(t(label))}</button></form>`;
  };
  const coming = toTell.filter((row) => row.arrival.arrivalDate >= when.today).length,
    past = toTell.length - coming;
  const count = [
    t(coming ? (coming === 1 ? "updates.to.one" : "updates.to.many") : "updates.to.none", { n: coming }),
    past ? t("updates.guest.past", { n: past }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const marks = pressed ? ` · ${h(t(`updates.${pressed.audience}.marked`))}` : "",
    heading = `${h(changeHeading(change))} <small>${h(count)}</small>${marks}`,
    body = `${comparison(change)}${exclusion}${audienceLists(toTell, leftOut, when)}<div class="do">${button("everybody")}${button("nobody")}</div>`;
  if (excluded.length && (change.suppressed || !toTell.length)) {
    const label = change.wordingOnly ? "updates.wording.earlier" : "updates.removed",
      wording = `${change.unit.after ? "" : `<span>${h(t(label))}</span>`}${change.unit.after ? marked(change.after, change.before) : marked(change.before.slice(change.after.length).trim(), "")}`;
    return `<details class="rule-change trip-review"><summary>${wording}${exclusion}<span>${h(t("updates.trip.review"))}</span></summary><h3>${heading}</h3>${body}</details>`;
  }
  return change.suppressed || !toTell.length
    ? `<details class="rule-change"><summary>${heading}</summary>${body}</details>`
    : `<article class="rule-change"><h3>${heading}</h3>${body}</article>`;
}

function comparison({ before, after, unit, wordingOnly }: RuleChange) {
  const was = `<h4>${h(t(wordingOnly ? "updates.wording.earlier" : "updates.before"))}</h4>${marked(before, after)}`,
    now = `<h4>${h(t(wordingOnly ? "updates.wording.current" : "updates.now"))}</h4>${marked(after, before)}`;
  if (!before || !after)
    return `<h4>${h(t(wordingOnly ? (after ? "updates.wording.current" : "updates.wording.earlier") : after ? "updates.added" : "updates.removed"))}</h4>${rule(after || before)}`;
  return unit.before ? `<div class="rule-pair"><div>${was}</div><div>${now}</div></div>` : now;
}

function audienceLists(toTell: DeskRow[], leftOut: { row: DeskRow; reasons: string[] }[], when: When) {
  const names = (some: DeskRow[], target: "update" | "arrival") =>
    `<ul>${some.map(({ arrival }) => `<li><a href="#${target}-${h(arrival.id)}">${h(arrival.guestName)} · ${h(when.date(arrival.arrivalDate))}</a></li>`).join("")}</ul>`;
  const byReason = new Map<string, DeskRow[]>();
  for (const { row, reasons } of leftOut) {
    const why = reasons.join(" · ");
    byReason.set(why, [...(byReason.get(why) ?? []), row]);
  }
  const reasons = [...byReason].map(([why, some]) => `<p>${h(why)}</p>${names(some, "arrival")}`).join("");
  return `${toTell.length ? `<details><summary>${h(t("updates.to.list", { n: toTell.length }))}</summary>${names(toTell, "update")}</details>` : ""}${leftOut.length ? `<details><summary>${h(t("updates.left.list", { n: leftOut.length }))}</summary>${reasons}</details>` : ""}`;
}

/** The guests with a finished quiz first. Whoever only has the link waits in a closed list until shortly before arrival. */
function upcomingMessages(upcoming: DeskRow[], buildingId: string, when: When, just: Just) {
  const list = (some: DeskRow[]) => messageList(some, buildingId, when, just, upcoming[0]),
    fold = (label: "updates.messages" | "updates.links" | "updates.later", some: DeskRow[], open = false) =>
      `<details${open ? " open" : ""}><summary>${h(t(label, { n: some.length }))}</summary>${list(some)}</details>`;
  const finished = upcoming.filter((row) => row.attempt?.submittedAt),
    linked = upcoming.filter((row) => !row.attempt?.submittedAt),
    near = linked.filter((row) => row.arrival.arrivalDate <= when.soon),
    later = linked.filter((row) => row.arrival.arrivalDate > when.soon);
  const open = just.did === "sent" || finished.some((row) => row.arrival.id === just.guest),
    first = finished.length > 1 ? fold("updates.messages", finished, open) : list(finished);
  if (!near.length) return first + (linked.length ? fold("updates.links", linked) : "");
  return `${first}<div class="link-updates"><h3>${h(t("updates.links", { n: linked.length }))}</h3>${list(near)}${later.length ? fold("updates.later", later) : ""}</div>`;
}

function messageList(some: DeskRow[], buildingId: string, when: When, just: Just, next?: DeskRow) {
  const message = (row: DeskRow) => {
    const { arrival, attempt, actions, updates } = row,
      name = arrival.guestName,
      topics = helpTopics(row),
      headings = listed(unique(pendingUpdates(row).map(changeHeading))),
      maybe = pendingUpdates(row).some((change) => change.conditional.length) ? ` · ${h(t("updates.maybe"))}` : "";
    const asks = asksForHelp(row)
      ? `<br><span class="asks-help">${h(t(topics.length ? "updates.asks.help" : "updates.asks.help.any", { topics: listed(topics) }))}</span>`
      : "";
    const lines = row.message
      .split("\n")
      .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / config.messageLineLength)), 1);
    const button = (label: "desk.copy" | "desk.sent", attributes: string) =>
      `<button ${attributes} aria-label="${h(t("desk.for", { label: t(label), name }))}">${h(t(label))}</button>`;
    const form = `<form method="post" action="/desk/actions">${hidden("requestId", requestId())}${hidden("buildingId", buildingId)}${hidden("arrivalId", arrival.id)}${hidden("attemptId", attempt?.submittedAt ? attempt.id : "")}${hidden("revision", actions.revision)}${hidden("pageHash", updates!.copy.pageHash ?? "")}${hidden("messageKind", updates!.copy.kind)}${hidden("draftId", updates!.copy.draftId ?? "")}${hidden("update", "1")}${button("desk.copy", `type="button" data-copy="u-${h(arrival.id)}" data-draft-id="${h(updates!.copy.pageHash ? (updates!.copy.draftId ?? "") : "")}" hidden`)}${button("desk.sent", 'name="state" value="sent"')}</form>`;
    const open = arrival.id === just.guest || (just.did === "sent" && row === next);
    return `<li class="arrival brief" id="update-${h(arrival.id)}"><details${open ? " open" : ""}><summary><strong>${h(name)}</strong> · ${h(when.date(arrival.arrivalDate))}<br>${h(headings)}${maybe}${asks}</summary><textarea class="field message" aria-label="${h(t("desk.message", { name }))}" id="u-${h(arrival.id)}" rows="${lines}" readonly>${h(row.message)}</textarea><div class="do">${form}</div></details></li>`;
  };
  return `<ul class="arrivals">${some.map(message).join("")}</ul>`;
}

/** What the last press did. */
function feedback(rows: DeskRow[], pending: DeskRow[], just: Just) {
  const says = (text: string, style = "") => `<p${style} role="status" tabindex="-1">${h(text)}</p>`,
    guest = rows.find((row) => row.arrival.id === just.guest),
    stillPending = pending.some((row) => row.arrival.id === just.guest);
  if (just.did === "changed" && just.update) return says(t("desk.did.changed"));
  if (just.did !== "sent") return "";
  if (just.update && !pending.length) return says(t("updates.done"), ' class="updates-status"');
  if (!just.guest || (!just.update && !stillPending)) return "";
  return says(t(stillPending ? "updates.recorded.earlier" : "updates.sent", { name: guest?.arrival.guestName ?? "" }));
}

import type { PageCheck } from "./page-checks.ts";
import type { DeskRow } from "./model.ts";
import { isDue, readerId, readers, ruleKey, sameRule, type RuleChange } from "./rule-changes.ts";
import type { Review } from "./store-updates.ts";
import { changeHeading } from "./store-updates.ts";
import { config, getBuilding } from "./config.ts";
import { h } from "./view-common.ts";
import { t } from "./text.ts";
import { hidden, rule, clock, unique } from "./staff-common.ts";
import { requestId } from "./idempotency.ts";

type Just = { guest: string; did: string; update?: boolean; review?: boolean; change?: string };

/** Only presentation: the core has already chosen the words and recipients. */
export function marked(text: string, other: string) {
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
  let at = 0;
  return `<blockquote class="says">${text
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s+$/.test(part)) return h(part).replaceAll("\n", "<br>");
      const changed = at >= first && at < last;
      at++;
      return changed ? `<mark class="word-change">${h(part)}</mark>` : h(part);
    })
    .join("")}</blockquote>`;
}

export const pendingUpdates = (row: DeskRow) => row.updates?.changes.filter(isDue) ?? [];

function ownChange(change: RuleChange, row: DeskRow) {
  const changes = row.updates?.changes ?? [];
  return (
    changes.find((candidate) => candidate.id === change.id) ??
    changes.find((candidate) => sameRule(candidate.unit, change.unit)) ??
    changes.find((candidate) => candidate.ruleId === change.ruleId)
  );
}

/** Read the core's per-guest result. No audience matching belongs in the view. */
export function changeAudience(change: RuleChange & Partial<Pick<Review, "excludedFor">>, rows: DeskRow[]) {
  const toTell: DeskRow[] = [],
    leftOut: { row: DeskRow; reasons: string[] }[] = [];
  for (const row of rows) {
    const own = ownChange(change, row);
    if (own && isDue(own)) {
      toTell.push(row);
      continue;
    }
    const reasons = own?.pending
      ? [t("updates.left.pending")]
      : own?.blockedBy?.length
        ? [t("updates.left.waiting")]
        : own?.suppressed
          ? [t("updates.left.unchanged")]
          : own?.excluded.length || change.excludedFor?.[row.arrival.id]?.length
            ? (own?.excluded.length ? own.excluded : change.excludedFor![row.arrival.id]).map(saidNo)
            : row.updates?.baselineHash
              ? [savedReason(change, row)]
              : [
                  t(
                    row.actions.messageSentAt ||
                      row.updates?.history.some((mark) => !mark.undoneAt && mark.kind === "invite")
                      ? "updates.left.unknown"
                      : "updates.left.unsent",
                  ),
                ];
    leftOut.push({ row, reasons });
  }
  return { toTell, leftOut };
}

function savedReason(change: RuleChange, row: DeskRow) {
  const { unit } = change;
  if (!unit.after) {
    const updates = row.updates!;
    const last = updates.history.find(
      (mark) => !mark.undoneAt && ["message", "invite"].includes(mark.kind) && mark.pageHash === updates.baselineHash,
    );
    const lines = unit.members ?? unit.before.split("\n").map((before) => ({ ...unit, before }));
    const keys = lines.map((line) => readerId(line.from ?? line.place, line.before));
    const told =
      updates.baselineKind !== "quiz" &&
      !!last &&
      keys.length > 0 &&
      keys.every((key) => updates.previouslyCovered?.has(key) && !updates.covered?.has(key)) &&
      !last.leftOut.some((item) => sameRule(item, unit));
    return t(told ? "updates.left.told" : "updates.left.absent");
  }
  const { covered, baselineKind } = row.updates!;
  const lines =
    unit.members ?? unit.after.split("\n").map((after) => ({ place: unit.place, after, context: unit.context }));
  if (
    !lines.every((line) => covered?.has(readerId(line.place, line.after, line.context?.after ?? unit.context?.after)))
  )
    return t("updates.left.other");
  return t(baselineKind === "message" ? "updates.left.told" : "updates.left.present");
}

function saidNo(topicId: string) {
  const labels = {
    parking: "updates.left.parking",
    "second-car": "updates.left.second-car",
    pets: "updates.left.pets",
    visitors: "updates.left.visitors",
  } as const;
  const label = labels[topicId as keyof typeof labels];
  return label ? t(label) : (config.topics.find((topic) => topic.id === topicId)?.name ?? topicId);
}

function comparisonTitle(change: RuleChange) {
  return change.pending && change.labelChange ? t(`updates.label.${change.labelChange.kind}`) : changeHeading(change);
}

function comparison(change: RuleChange) {
  if (change.labelChange) {
    const { before, after, lines, kind } = change.labelChange;
    const section =
      change.pending && kind !== "heading" && change.heading ? `<p class="quiet">${h(change.heading)}</p>` : "";
    const visible = config.reviewLinesShown;
    const more = lines.length - visible;
    const list = (items: string[]) =>
      `<ul class="review-lines">${items.map((line) => `<li>${h(line)}</li>`).join("")}</ul>`;
    return (
      section +
      pair(before, after) +
      list(lines.slice(0, visible)) +
      (more > 0
        ? `<details><summary>${h(t(more === 1 ? "updates.label.one" : "updates.label.more", { n: more }))}</summary>${list(lines.slice(visible))}</details>`
        : "")
    );
  }
  const { unit } = change;
  const before = change.cardBefore ?? change.before;
  const after = change.cardAfter ?? change.after;
  const piece = (text: string) => `<blockquote class="says">${h(text).replaceAll("\n", "<br>")}</blockquote>`;
  const under = change.currentContextOnly || (change.removedUnder && ruleKey(after) === ruleKey(change.removedUnder));
  if (!unit.after && !change.contextRemoval)
    return `${after ? `<h4>${h(t(under ? "updates.under" : "updates.now"))}</h4>${piece(after)}` : ""}<h4>${h(t("updates.gone"))}</h4>${piece(change.removed ?? before.slice(after.length).trim())}`;
  if (!before) return `<h4>${h(t("updates.added"))}</h4>${piece(after)}`;
  return pair(before, after);
}

function pair(before: string, after: string) {
  return `<div class="rule-pair"><div><h4>${h(t("updates.before"))}</h4>${marked(before, after)}</div><div><h4>${h(t("updates.now"))}</h4>${marked(after, before)}</div></div>`;
}

function audienceForm(change: Review, buildingId: string) {
  const choices = [...readers, "unchanged", "metadata"] as const;
  const added = change.addedInSameSave;
  const hasCurrent = !!change.unit.after || change.contextRemoval;
  return `<form method="post" action="/desk/audience" class="audience-form" novalidate>${hidden("requestId", requestId())}${hidden("buildingId", buildingId)}${hidden("pageHash", change.pageHash)}${hidden("changeId", change.id)}${hidden("revision", change.revision)}${added.length && !change.unit.after ? `<p>${h(t("updates.added.same"))}</p>${added.map(rule).join("")}` : ""}<fieldset><legend>${h(t(hasCurrent ? "updates.question" : "updates.question.removed"))}</legend>${choices
    .filter((choice) => !change.labelChange || choice !== "metadata")
    .map((choice) => {
      const label = t(
        choice === "unchanged"
          ? change.labelChange?.kind === "heading"
            ? "updates.label.same"
            : !hasCurrent
              ? "updates.choice.still"
              : !change.unit.before
                ? "updates.choice.irrelevant"
                : "updates.choice.unchanged"
          : `updates.choice.${choice}`,
      );
      const count = readers.includes(choice as (typeof readers)[number])
        ? ` · ${h(guestCount(change.arrivals[choice as (typeof readers)[number]].length))}`
        : "";
      const note =
        choice === (change.currentAudience ?? change.previousAudience)
          ? t("updates.last")
          : choice === change.proposal
            ? t("updates.proposal")
            : "";
      return `<label class="reader-choice"><input type="radio" name="state" value="${choice}" required><span>${h(label)}${count}${note ? ` <small>${h(note)}</small>` : ""}</span></label>`;
    })
    .join(
      "",
    )}</fieldset>${change.includesUnanswered ? `<p class="quiet">${h(t("updates.unanswered"))}</p>` : ""}${change.previousAudience && change.previousAudience !== "metadata" ? `<p class="quiet">${h(t("updates.former"))}</p>` : ""}<p class="quiet">${h(t("updates.save.note"))}</p><button class="main">${h(t("updates.save"))}</button></form>`;
}

const guestCount = (n: number) =>
  t(n === 0 ? "updates.choice.none" : n === 1 ? "updates.choice.one" : "updates.choice.count", { n });

function undoChoice(change: Review, buildingId: string) {
  const decision = change.decision;
  return decision
    ? `<form method="post" action="/desk/audience">${hidden("requestId", requestId())}${hidden("buildingId", buildingId)}${hidden("pageHash", change.pageHash)}${hidden("changeId", decision.id)}${hidden("revision", change.revision)}<button class="plain" name="state" value="undo-${decision.audience === "nobody" ? "unchanged" : decision.audience}">${h(t("desk.undo"))}</button></form>`
    : "";
}

function reviewCard(change: Review, buildingId: string) {
  return `<article class="rule-change" id="review-${h(change.id)}"><h3>${h(comparisonTitle(change))}</h3>${comparison(change)}${audienceForm(change, buildingId)}</article>`;
}

function decidedCard(change: Review, buildingId: string, rows: DeskRow[], when: ReturnType<typeof clock>) {
  const { toTell, leftOut } = changeAudience(change, rows);
  const informed = leftOut.filter(({ reasons }) => reasons.includes(t("updates.left.told")));
  const uncertain = leftOut.filter(({ reasons }) =>
    reasons.some((reason) =>
      [t("updates.left.unknown"), t("updates.left.other"), t("updates.left.waiting")].includes(reason),
    ),
  );
  const unnecessary = leftOut.filter((item) => !informed.includes(item) && !uncertain.includes(item));
  const count = [
    t(toTell.length === 1 ? "updates.to.one" : toTell.length ? "updates.to.many" : "updates.to.none", {
      n: toTell.length,
    }),
    unnecessary.length
      ? t(unnecessary.length === 1 ? "updates.dont.need.one" : "updates.dont.need", { n: unnecessary.length })
      : "",
    informed.length
      ? t(informed.length === 1 ? "updates.informed.one" : "updates.informed", { n: informed.length })
      : "",
    uncertain.length
      ? t(uncertain.length === 1 ? "updates.need.check.one" : "updates.need.check", { n: uncertain.length })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const name = (row: DeskRow, reason: string) =>
    `<li><a href="#arrival-${h(row.arrival.id)}">${h(row.arrival.guestName)}</a>${reason ? ` · ${h(reason)}` : ""}</li>`;
  const names =
    toTell.map((row) => name(row, "")).join("") +
    leftOut
      .map(({ row, reasons }) =>
        name(
          row,
          reasons.join(" · ") +
            (informed.some((item) => item.row === row) && row.actions.messageSentAt
              ? ` · ${when.full(row.actions.messageSentAt)}`
              : ""),
        ),
      )
      .join("");
  const blocked =
    !!change.blockedBy?.length ||
    rows.some((row) => ownChange(change, row)?.pending || ownChange(change, row)?.blockedBy?.length);
  return `<article class="rule-change"><h3>${h(comparisonTitle(change))}</h3>${comparison(change)}<p>${h(blocked ? t("updates.left.waiting") : count)}</p>${!toTell.length && !blocked && !uncertain.length ? `<p class="quiet">${h(t("updates.done.all"))}</p>` : ""}<ul class="audience-names">${names}</ul><div class="do">${undoChoice(change, buildingId)}</div><details><summary>${h(t("updates.edit"))}</summary>${audienceForm(change, buildingId)}</details></article>`;
}

function checkDetails(buildingId: string, { places, details, anchor }: PageCheck) {
  details ??= {
    before: [t("updates.check.earlier.unknown")],
    after: [t("updates.check.current.unknown")],
    historical: false,
  };
  const names = places.filter(Boolean).join(", ");
  const side = (title: string, lines: string[]) =>
    `<div><h4>${h(title)}</h4>${
      lines.length
        ? lines.map((line) => `<blockquote class="says">${h(line)}</blockquote>`).join("")
        : `<p>${h(t("updates.not.on.page"))}</p>`
    }</div>`;
  const pair = details
    ? `<div class="rule-pair">${side(t("updates.before"), details.before)}${side(t(details.historical ? "updates.afterEdit" : "updates.now"), details.after)}</div>`
    : "";
  return `<div class="check-detail"><p>${h(names ? t("updates.check.places", { places: names }) : t("updates.check.page"))} <a href="/rules/${h(buildingId)}?from=desk${anchor ? "#" + h(anchor) : ""}">${h(t("updates.read"))}</a></p>${pair}</div>`;
}

export function changesPanel(
  buildingId: string,
  rows: DeskRow[],
  now: Date,
  just: Just,
  reviews: Review[] = [],
  buildingChecks?: PageCheck[],
) {
  const when = clock(getBuilding(buildingId).timeZone, now),
    recent = rows.filter((row) => row.arrival.arrivalDate >= when.since);
  const waiting = reviews.filter((change) => change.pending),
    decided = reviews.filter((change) => !change.pending);
  const due = recent.filter((row) => pendingUpdates(row).length);
  const nextIds = new Set(waiting.flatMap((change) => change.arrivals.everybody));
  const next = recent
    .filter((row) => row.arrival.arrivalDate >= when.today && nextIds.has(row.arrival.id))
    .sort((a, b) => a.arrival.arrivalDate.localeCompare(b.arrival.arrivalDate))[0];
  const nextDay = next ? when.day(next.arrival.arrivalDate) : "";
  const saved =
    just.change &&
    reviews.find(
      (change) =>
        change.id === just.change || change.decision?.edit === just.change || change.decision?.id === just.change,
    );
  const feedback =
    just.did === "pick"
      ? t("updates.pick")
      : just.did === "audience_undo"
        ? t("desk.did.undo")
        : just.did === "review_changed"
          ? t("updates.stale")
          : just.did === "audience"
            ? t(
                saved && ["unchanged", "nobody", "metadata"].includes(saved.decision?.audience ?? "")
                  ? "updates.saved.nobody"
                  : due.length === 0
                    ? "updates.saved.none"
                    : due.length === 1
                      ? "updates.saved.one"
                      : "updates.saved",
                {
                  n: due.length,
                },
              )
            : "";
  const result = feedback
    ? `<div class="review-saved"><p role="status" tabindex="-1">${h(feedback)}</p>${just.did === "audience" && saved ? undoChoice(saved, buildingId) : ""}</div>`
    : "";
  const notice = waiting.length
    ? `<section class="review-notice"><p>${h(t(waiting.length === 1 ? "updates.waiting.one" : "updates.waiting.many", { n: waiting.length }))}${next ? ` ${h(t("updates.next", { name: next.arrival.guestName, day: [t("desk.day.today"), t("desk.day.tomorrow")].includes(nextDay) ? nextDay.toLowerCase() : nextDay }))}` : ""}</p><a class="button main" href="/desk?building=${h(buildingId)}&review=1#rule-questions" data-review-toggle data-open="${h(t("updates.choose"))}" data-close="${h(t("updates.close"))}" aria-expanded="${!!just.review}" aria-controls="rule-questions">${h(t(just.review ? "updates.close" : "updates.choose"))}</a><div id="rule-questions"${just.review ? "" : " hidden"}>${waiting.map((change) => reviewCard(change, buildingId)).join("")}</div></section>`
    : due.length
      ? `<p class="review-notice">${h(t("updates.notice.due", { topics: unique(due.flatMap((row) => pendingUpdates(row).map(changeHeading))).join(", "), count: t(due.length === 1 ? "updates.to.one" : "updates.to.many", { n: due.length }) }))} <a href="#rule-updates">${h(t("updates.read.changes"))}</a></p>`
      : "";
  const checks = buildingChecks ?? [
    ...new Map(recent.flatMap((row) => row.updates?.pageChecks ?? []).map((check) => [check.id, check])).values(),
  ];
  const checkLine = checks.length
    ? `<div class="page-check">${checks.map((check) => checkDetails(buildingId, check)).join("")}<form method="post" action="/desk/page-checks">${hidden("requestId", requestId())}${hidden("buildingId", buildingId)}${hidden("checkIds", JSON.stringify(checks.flatMap((check) => check.ids ?? [check.id])))}<button class="plain">${h(t("updates.checked"))}</button></form></div>`
    : "";
  return {
    count: due.length,
    pending: waiting.length,
    notice: result + notice,
    html:
      decided.length || checks.length
        ? `<section class="rule-updates" id="rule-updates"><h2>${h(t("updates.title"))}</h2>${checkLine}${decided.map((change) => decidedCard(change, buildingId, recent, when)).join("")}</section>`
        : "",
  };
}

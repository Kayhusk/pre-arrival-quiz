import { config, getBuilding } from "./config.ts";
import { t } from "./text.ts";
import { h } from "./views.ts";
import { subjectImage } from "./subjects.ts";
import { wholeRule, wholeRules } from "./whole-rule.ts";
import type { Quiz } from "./model.ts";
import type { Store } from "./store.ts";
import { enough, oftenMissed } from "./learning.ts";
import { readAt } from "./dates.ts";
import { rule, staffPage } from "./staff-common.ts";
export function managerPage(
  buildingId: string,
  report: Awaited<ReturnType<Store["manager"]>>,
  _now = new Date(),
  current: Quiz | null = null,
  canWrite = false,
) {
  const b = getBuilding(buildingId),
    few = report.firstAttempts < config.smallSampleSize;
  const rules = report.rules.filter((r) => r.didntKnow),
    known = report.rules.filter((r) => !r.didntKnow);
  type Row = (typeof rules)[number];
  /** One thin bar per rule: believed something wrong, didn't know, and the rest of the guests who were asked. The list below it says the same in words. */
  const bar = (r: Row) => {
    const gap = r.didntKnow - r.wrong,
      unit = 100 / r.shown,
      part = (kind: string, from: number, count: number) =>
        count ? `<rect class="${kind}" x="${from * unit}%" width="${count * unit}%" height="8"/>` : "";
    return `<svg class="bar" height="8" aria-hidden="true"><rect class="all" width="100%" height="8"/>${part("wrong", 0, r.wrong)}${part("gap", r.wrong, gap)}${r.wrong && gap ? `<rect class="space" x="${r.wrong * unit}%" width="2" height="8"/>` : ""}</svg>`;
  };
  const split = (r: Row) =>
    [
      [r.wrong, "wrong", t("mgr.split.wrong", { w: r.wrong })],
      [r.incomplete, "gap", t("mgr.split.incomplete", { n: r.incomplete })],
      [r.unsure, "gap", r.unsure === 1 ? t("mgr.split.unsure.one") : t("mgr.split.unsure", { u: r.unsure })],
      [r.leftOpen, "gap", t("mgr.split.open", { o: r.leftOpen })],
    ]
      .filter(([count]) => count)
      .map(([, kind, words]) => `<li class="${kind}">${h(words)}</li>`)
      .join("");
  const choices = (r: Row) => {
    const several = r.questions.length > 1;
    const label = several ? t("mgr.versions", { n: r.questions.length }) : t("mgr.choices");
    const version = (q: Row["questions"][number]) => {
      const picked = (n: number) => `<b>${h(t("mgr.picked", { n, s: q.shown }))}</b>`;
      const options = q.options.map(
        (o) =>
          `<li><span><strong class="${o.correct ? "right" : "belief"}">${h(t(o.correct ? "mgr.right" : "mgr.wrong"))}</strong> ${h(o.text)}</span>${picked(o.picked)}</li>`,
      );
      return `<div class="version">
        ${several ? `<h3>${h(q.prompt)}</h3>` : ""}

        <ul>${options.join("")}</ul>
        <ul class="omissions"><li>${h(t("mgr.unsure"))}${picked(q.unsure)}</li><li>${h(t("mgr.open"))}${picked(q.leftOpen)}</li></ul>
      </div>`;
    };
    return `<details class="choices"><summary aria-label="${h(t("mgr.details", { label, prompt: r.prompt }))}">${h(label)}</summary>${r.questions.map(version).join("")}</details>`;
  };
  const row = (r: Row) => {
    const before = r.before
      ? `<p class="quiet small prior">${h(t("mgr.before", { n: r.before.didntKnow, s: r.before.shown }))}</p>`
      : "";
    const again = r.again
      ? `<p class="quiet small prior">${h(t("mgr.again", { b: r.again.before.didntKnow, bs: r.again.before.shown, n: r.again.since.didntKnow, s: r.again.since.shown }))}</p>`
      : "";
    const flag =
      r.again && enough(r.again.since)
        ? t(oftenMissed(r.again.since) ? "mgr.again.still" : "mgr.again.better")
        : !r.few && r.didntKnow / r.shown >= config.flagShare
          ? t("mgr.flag")
          : "";
    // Said once above the list if nobody can go by any number yet, and at the rule only if it is this one.
    const small = r.few && !few && !(r.again && enough(r.again.since)) ? `<p class="tag">${h(t("mgr.small"))}</p>` : "";
    const says = (quotes: string[]) =>
      wholeRules(current?.rulesText ?? "", quotes)
        .map(rule)
        .join("");
    const part = r.mostMissed;
    const wrong =
      r.mostCommonWrongPick && r.mostCommonWrongQuote
        ? `<p class="belief">${h(t("mgr.pick", { option: r.mostCommonWrongPick }))}</p>${says([r.mostCommonWrongQuote])}`
        : "";
    const same =
      r.mostCommonWrongQuote && part?.sentence === wholeRule(current?.rulesText ?? "", r.mostCommonWrongQuote);
    const evidence =
      part && !same
        ? `<p>${h(t(part.guests === 1 ? "mgr.part.one" : "mgr.part", { n: part.guests }))}</p>${rule(part.sentence)}${wrong}`
        : wrong || says(r.quotes);
    const rounded = Math.round((100 * r.didntKnow) / r.shown);
    const percent =
      rounded === 0 && r.didntKnow ? "<1%" : rounded === 100 && r.didntKnow < r.shown ? ">99%" : rounded + "%";
    const count = { n: r.didntKnow, s: r.shown };
    const number = r.few ? t("mgr.picked", count) : percent;
    const label = r.few ? t(r.shown === 1 ? "mgr.missed.one" : "mgr.missed") : t("mgr.each", count);
    const figures = r.didntKnow
      ? `<p class="count"><strong>${h(number)}</strong> <span class="each">${h(label)}</span></p>${r.few ? "" : bar(r)}${small}<ul class="split">${split(r)}</ul>`
      : `<p>${h(r.shown === 1 ? t("mgr.known.one") : t("mgr.known.count", { s: r.shown }))}</p>`;
    return `<li>${subjectImage(r, 48)}
      <h2 class="prompt">${h(r.prompt)}</h2>
      <div class="figures">${figures}${before}${again}</div>
      ${r.didntKnow || flag ? `<div class="about">${flag ? `<p class="notice">${h(flag)}</p>` : ""}${r.didntKnow ? evidence : ""}</div>` : ""}
      ${choices(r)}
    </li>`;
  };
  const fewKey = report.earlierAttempts
    ? report.firstAttempts === 1
      ? "mgr.counted.one"
      : "mgr.counted"
    : report.firstAttempts === 1
      ? "mgr.few.one"
      : "mgr.few";
  const sampleNote =
    few && report.firstAttempts ? `<p class="hint">${h(t(fewKey, { n: report.firstAttempts }))}</p>` : "";
  const writeLink = canWrite
    ? `<p class="hint"><a href="/manager/quizzes?building=${encodeURIComponent(b.id)}">${h(t("mgr.write"))}</a></p>`
    : "";
  /** What the quiz in use asks again because guests got it wrong, and how it is going since. */
  const learned =
    report.rulesAvailable && current?.rulesHash === report.rulesHash ? (current.generation?.learned ?? []) : [];
  const learnedLines = learned
    .map((l) => {
      const since = report.rules.find((r) => r.ruleId === l.ruleId)?.again?.since,
        about = l.subject[0].toLowerCase() + l.subject.slice(1);
      const before = [
        t(l.asked ? "questions.again.before" : "questions.again.missed", { n: l.didntKnow, s: l.shown }),
        l.wrongPick && t("questions.pick", { option: l.wrongPick }),
      ]
        .filter(Boolean)
        .join(" ");
      return `<p>${h(t(l.asked ? "questions.again.yes" : "questions.again.no", { about }))} ${h(before)}${l.asked ? ` <strong>${h(since?.shown ? t("questions.again.since", { n: since.didntKnow, s: since.shown }) : t("questions.again.since.none"))}</strong>` : ""}</p>`;
    })
    .join("");
  const learnedPart =
    learnedLines && `<section class="todo"><h2>${h(t("questions.again"))}</h2>${learnedLines}</section>`;
  const taken = report.firstAttempts + report.earlierAttempts;
  const saved =
    !report.rulesAvailable && report.rulesReadAt
      ? `<p class="notice">${h(t("rules.unread", { date: readAt(report.rulesReadAt, b.timeZone) }))}</p>`
      : "";
  const summary = !taken
    ? t("mgr.empty")
    : !report.firstAttempts
      ? t("mgr.changed")
      : t(report.totalArrivals === 1 ? "mgr.taken.one" : "mgr.taken", { t: taken, a: report.totalArrivals });
  return staffPage(
    b.id,
    "manager",
    t("mgr.title", { building: b.name }),
    summary,
    `${saved}${report.demoCount ? `<p class="quiet hint">${h(t(report.demoCount === 1 ? "mgr.sample" : "mgr.samples", { n: report.demoCount }))}</p>` : ""}
    ${report.earlierAnswers ? `<p class="hint">${h(t(report.earlierAnswers === 1 ? "mgr.older.one" : "mgr.older", { n: report.earlierAnswers }))}</p>` : ""}
    ${sampleNote}${writeLink}
    ${rules.length ? `<section class="missed"><ul>${rules.map(row).join("")}</ul></section>` : ""}
    ${known.length ? `<section class="missed"><h2 class="heads">${h(t("mgr.known", { x: known.length }))}</h2><ul>${known.map(row).join("")}</ul></section>` : ""}
    ${learnedPart}`,
  );
}

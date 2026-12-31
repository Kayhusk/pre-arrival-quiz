import { subjectImage } from "./subjects.ts";
import { hidden } from "./staff-common.ts";
import { requestId } from "./idempotency.ts";
import { lostTopics } from "./withdraw.ts";
import type { Quiz } from "./model.ts";
import type { GenerationRun } from "./generation-store.ts";
import { config, getBuilding } from "./config.ts";
import { h } from "./view-common.ts";
import { t } from "./text.ts";
import { questionsProblem, questionsOutProblem } from "./text.questions.ts";
import { missedRules } from "./learning.ts";
import type { Store } from "./store.ts";

type Report = Awaited<ReturnType<Store["manager"]>>;
function nextPanel(current: Quiz | null, report: Report) {
  const missed = missedRules(report.rules);
  if (current?.rulesHash === report.rulesHash) {
    // Answers to the old question still count on the list, but not here.
    const newer = missed.map(({ ruleId }) => {
      if (!current.generation?.learned?.some((old) => old.asked && old.ruleId === ruleId)) return null;
      return report.rules.find((r) => r.ruleId === ruleId)?.again?.since.shown ?? 0;
    });
    const n = newer[0];
    if (newer.length && n !== null && newer.every((count) => count !== null && count < config.smallSampleSize)) {
      const message = newer.some((count) => count !== n)
        ? t("questions.few.mixed")
        : t(n === 0 ? "questions.few.none" : n === 1 ? "questions.few.one" : "questions.few", { n });
      return `<p>${h(message)}</p>`;
    }
    const total = report.firstAttempts;
    // Different quiz versions can be based on the same rules.
    if (total && total < config.smallSampleSize)
      return `<p>${h(t(total === 1 ? "questions.few.rules.one" : "questions.few.rules", { n: total }))}</p>`;
  }
  if (!missed.length) return "";
  return `<p>${h(t("questions.next"))}</p><ul class="learn">${missed.map((l) => `<li>${h(t("questions.next.rule", { subject: l.subject, n: l.didntKnow, s: l.shown }))} ${l.wrongPick ? h(t("questions.pick", { option: l.wrongPick })) : ""}</li>`).join("")}</ul>`;
}

const topicNames = (ids: string[]) =>
  new Intl.ListFormat("en", { type: "disjunction" }).format(
    ids.map((id) => (config.topics.find((t) => t.id === id)?.name ?? id).toLowerCase()),
  );
const fields = (id: string) => hidden("buildingId", id) + hidden("requestId", requestId());
const self = (id: string) => "/manager/quizzes?building=" + encodeURIComponent(id);

function questionList(quiz: Quiz, editable: boolean) {
  const required = getBuilding(quiz.buildingId).mustAsk;
  const floor = quiz.questions.length <= config.minQuestions;
  const items = quiz.questions.map((q, i) => {
    const lost = lostTopics(quiz, q, required);
    const action =
      !editable || floor
        ? ""
        : `<details class="remove">
      <summary aria-describedby="prompt-${i}"><span class="begin">${h(t("questions.out"))}</span><span class="keep">${h(t("questions.out.no"))}</span></summary>
      <form action="/manager/remove" method="post">
        ${fields(quiz.buildingId)}${hidden("quizId", quiz.id)}${hidden("questionId", q.id)}
        <p>${h(t("questions.out.what"))}</p>
        ${lost.length ? `<p class="notice">${h(t("questions.out.topic", { topic: topicNames(lost) }))}</p>${hidden("acknowledge", 1)}` : ""}
        <label>${h(t("questions.out.why"))}<input class="field" type="text" name="reason" required pattern=".*\\S.*"></label>
        <button type="submit" class="main">${h(t(lost.length ? "questions.out.anyway" : "questions.out.yes"))}</button>
      </form>
      </details>`;
    const answers = q.options
      .map((o) => {
        const right = q.correctOptionIds.includes(o.id);
        return `<li><strong class="${right ? "right" : "wrong"}">${h(t(right ? "mgr.right" : "mgr.wrong"))}</strong> ${h(o.text)}</li>`;
      })
      .join("");
    return `<li id="item-${i}" tabindex="-1">${subjectImage(q, 48)}<h2 class="ask" id="prompt-${i}">${h(q.prompt)}</h2>
      <ul class="answers" role="list" aria-labelledby="prompt-${i}">${answers}</ul>${action}</li>`;
  });
  return `<div class="questions">${floor ? `<p>${h(t("questions.out.few", { min: config.minQuestions }))}</p>` : ""}<ol>${items.join("")}</ol></div>`;
}

type Notice = { removed?: string; error?: string; removing?: boolean };
function stepKey(step: unknown) {
  switch (step) {
    case "rules":
    case "read":
      return "questions.step.rules";
    case "write":
    case "writer":
      return "questions.step.write";
    case "done":
    case "active":
      return "questions.step.done";
    default:
      return "questions.step.check";
  }
}
/** Where the run is: what is done, what happens now, what comes. app.js keeps it up to date, without a script there is a link. */
function stepList(now: ReturnType<typeof stepKey>, href: string) {
  const all = ["questions.step.rules", "questions.step.write", "questions.step.check", "questions.step.done"] as const,
    at = all.indexOf(now);
  return `<ol class="steps" data-progress>${all.map((key, i) => `<li${i < at ? ' class="past"' : i === at ? ' aria-current="step"' : ""}>${h(t(key))}</li>`).join("")}</ol>
    <noscript><p><a href="${href}&amp;made=1">${h(t("desk.refresh"))}</a></p></noscript>`;
}
export function generationPanel(
  buildingId: string,
  ready: boolean,
  current: Quiz | null,
  run: GenerationRun | null,
  _reason?: string | null,
  counts?: Report,
  justMade = false,
  notice: Notice = {},
) {
  const b = getBuilding(buildingId),
    report = run?.report;
  const date = (value: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone: b.timeZone, dateStyle: "medium", timeStyle: "short" }).format(
      new Date(value),
    );
  const time = run
    ? new Intl.DateTimeFormat("en-US", { timeZone: b.timeZone, timeStyle: "short" }).format(new Date(run.startedAt))
    : "";
  const cost = report?.cost as { knownUsd?: number; complete?: boolean } | undefined;
  const status: string | undefined = run?.status,
    running = status === "running",
    held = status === "pending";
  const stale = !!current && !!counts && counts.rulesHash !== current.rulesHash;
  const live = !!current && !stale;
  const keep = t(live ? "questions.keep" : "questions.keep.none");
  const missing = Array.isArray(report?.missingTopics) ? report.missingTopics.map(String) : [];
  const topics = topicNames(missing),
    same = !!current && run?.quizId === current.id;
  const problem =
    notice.error ??
    (status === "expired" ? "generation_expired" : status === "failed" ? String(report?.error ?? "failed") : "");
  const errors = notice.removing ? questionsOutProblem : questionsProblem;
  const errorKey =
    !ready && !notice.error && status === "failed"
      ? "questions.problem.previous"
      : Object.hasOwn(errors, problem)
        ? errors[problem]
        : "questions.problem.failed";
  const steps = Array.isArray(report?.steps) ? report.steps : [];
  const step = report?.step ?? steps.at(-1)?.step;
  const feedback = problem
    ? t(errorKey, { min: config.minQuestions, limit: config.generation.dailyLimit, keep, time })
    : notice.removed && notice.removed === current?.id
      ? t("questions.out.done", { n: current.questions.length })
      : running
        ? t("questions.running", { time, keep })
        : held
          ? t("questions.held", { topics, keep })
          : justMade && same
            ? t("questions.ready")
            : "";
  const write =
    ready && !running
      ? `<form method="post" action="/manager/quizzes">${fields(b.id)}<button class="main"${current ? ' aria-describedby="replace"' : ""}>${h(t(held || problem ? "questions.held.again" : "questions.write"))}</button></form>`
      : "";
  const use =
    held && run
      ? `<form method="post" action="/manager/use">${fields(b.id)}${hidden("runId", run.id)}<button${current ? ' aria-describedby="replace"' : ""}>${h(t("questions.held.use"))}</button></form>`
      : "";
  const last =
    run && report && !running
      ? `<details>
    <summary>${h(t(same ? "questions.run" : "questions.run.last"))}</summary>
    <p>${h(t("questions.run.time", { time: date(run.startedAt), s: Math.round(Number(report.durationMs ?? 0) / 1000), address: String(report.sourceUrl ?? b.rulesUrl) }))}</p>
    ${steps.length ? `<ol>${[...new Set(steps.map((s) => stepKey(s.step)))].map((k) => `<li>${h(t(k))}</li>`).join("")}</ol>` : ""}
    ${report.written ? `<p>${h(t("questions.run.counts", { w: Number(report.written), c: Number(report.accepted ?? 0), s: same ? current!.questions.length : 0 }))}</p>` : ""}
    ${cost?.knownUsd != null ? `<p>${h(t(cost.complete ? "questions.run.cost" : "questions.run.cost.least", { usd: cost.knownUsd.toFixed(2) }))}</p>` : ""}
    </details>`
      : "";
  return `<section class="todo" id="quiz-making">
    ${feedback ? `<p class="progress" role="${problem ? "alert" : "status"}">${h(feedback)}</p>` : ""}
    ${running ? stepList(stepKey(step ?? "rules"), self(b.id)) : ""}
    ${counts?.rulesAvailable && ready && !running && !held ? nextPanel(current, counts) : ""}
    ${current && (write || use) ? `<p id="replace">${h(t(held ? "questions.replace.held" : "questions.replace"))}</p>` : ""}
    ${write}${use}
    ${!running && !held && (!feedback || (!ready && errorKey !== "questions.problem.ai")) ? `<p>${h(t(ready ? "questions.how" : "questions.problem.ai"))}</p>` : ""}
    ${
      !current || stale
        ? `<p>${h(t(stale ? "questions.old" : "questions.none"))}</p>`
        : `
    <p>${h(t("questions.now", { n: current.questions.length, date: date(current.recordedAt) }))}</p>
    ${same && topics ? `<p class="notice">${h(t("questions.gap", { topics }))}</p>` : ""}
    ${questionList(current, !!counts?.rulesAvailable)}`
    }
    ${last}<a href="/rules/${h(b.id)}?from=questions">${h(t("desk.rules"))}</a>
  </section>`;
}

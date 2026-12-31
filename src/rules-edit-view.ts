import { getBuilding } from "./config.ts";
import { requestId } from "./idempotency.ts";
import { editorBlocks } from "./rules-editing.ts";
import { clock, hidden, staffPage } from "./staff-common.ts";
import { rulesProblem } from "./text.rules.ts";
import { t } from "./text.ts";
import { h } from "./views.ts";
import { renderRules } from "./rules-page.ts";

export type RulesVersion = {
  version: string;
  at: string | null;
  original: boolean;
  /** The page as it was then. With it the list says what was different. */
  text?: string;
};
export type RulesEditState = {
  text: string;
  /** Goes back unchanged with every form, so an old tab can't overwrite a newer page. */
  version: string;
  canUndo: boolean;
  savedAt: string | null;
  /** The page before the last save. With it the page marks what is new. */
  before?: string | null;
  quizMatches: boolean;
  aiReady: boolean;
  running: boolean;
  saved?: boolean;
  error?: string;
  draft?: { action: string; line: string; text: string };
  history?: RulesVersion[];
  historyBefore?: string | null;
  historyOpen?: boolean;
};
type Block = ReturnType<typeof editorBlocks>[number];
type Part = { line: number; title: string; level: number; rules: Block[] };

function partsOf(text: string): Part[] {
  const parts: Part[] = [];
  for (const block of editorBlocks(text)) {
    if (block.kind === "heading")
      parts.push({ line: block.line, title: block.text, level: block.level ?? 2, rules: [] });
    else {
      if (!parts.length) parts.push({ line: -1, title: "", level: 1, rules: [] });
      parts.at(-1)!.rules.push(block);
    }
  }
  return parts;
}

type Difference = { was?: string; now?: string; line?: number; part: string };
/** What a save changed, rule by rule and in the order of the page. A rule taken out and one put in under the same heading are one change. */
function differences(before: string, after: string): Difference[] {
  const rows = (text: string) =>
    partsOf(text).flatMap((part) => part.rules.map((rule) => ({ part: part.title, text: rule.text, line: rule.line })));
  const old = rows(before),
    now = rows(after),
    left = new Map<string, number>();
  for (const row of old) left.set(row.text, (left.get(row.text) ?? 0) + 1);
  const added = now.filter((row) => {
    const n = left.get(row.text) ?? 0;
    if (n) left.set(row.text, n - 1);
    return !n;
  });
  const gone = old.filter((row) => {
    const n = left.get(row.text) ?? 0;
    if (n) left.set(row.text, n - 1);
    return n;
  });
  const found: Difference[] = added.map((row) => {
    const at = gone.findIndex((was) => was.part === row.part);
    const was = at < 0 ? undefined : gone.splice(at, 1)[0].text;
    return { was, now: row.text, line: row.line, part: row.part };
  });
  return [...found, ...gone.map((row) => ({ was: row.text, part: row.part }))];
}

/** The new sentence with the old words struck through beside the new ones, so 18 to 25 is visible at once. */
function marked({ was, now = "" }: Difference) {
  if (was === undefined) return `<ins>${h(now)}</ins>`;
  const a = was.split(/(\s+)/),
    b = now.split(/(\s+)/);
  let start = 0,
    end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const cut = (words: string[]) => words.slice(start, words.length - end).join("");
  const out = cut(a),
    put = cut(b);
  return `${h(b.slice(0, start).join(""))}${out.trim() ? `<del>${h(out)}</del> ` : ""}${put.trim() ? `<ins>${h(put)}</ins>` : h(put)}${h(b.slice(b.length - end).join(""))}`;
}

export function rulesEditPage(buildingId: string, state: RulesEditState, now: Date) {
  const b = getBuilding(buildingId),
    on = clock(b.timeZone, now),
    parts = partsOf(state.text),
    { draft, error } = state;
  const fields = (action: string, line?: number) =>
    `${hidden("buildingId", b.id)}${hidden("requestId", requestId())}${hidden("version", state.version)}${hidden("action", action)}${line === undefined ? "" : hidden("line", line)}`;
  const form = (action: string, line: number | undefined, inside: string) =>
    `<form action="/manager/rules" method="post">${fields(action, line)}${inside}</form>`;
  const small = (action: string, label: string) =>
    form(action, undefined, `<button type="submit" class="plain">${h(label)}</button>`);

  const stale = error === "stale_rules";
  // An error stands in the open field it belongs to. On a page somebody else changed, the line may be another rule by now.
  const inField = (action: string, line: number) =>
    !!error && !stale && draft?.action === action && draft.line === String(line);
  const known = parts.some(
    (part) => inField("add", part.line) || part.rules.some((rule) => inField("change", rule.line)),
  );
  const problem = (adding = false) =>
    t(
      adding && error === "rule_empty"
        ? "edit.problem.empty.new"
        : Object.hasOwn(rulesProblem, error ?? "")
          ? rulesProblem[error!]
          : "edit.problem.failed",
    );
  const alert =
    error && !known
      ? `<div class="notice" role="alert"><p>${h(problem())}</p>${draft?.text ? `<p>${h(t("edit.problem.typed", { text: draft.text }))}</p>` : ""}</div>`
      : "";

  const field = (action: "change" | "add", line: number, label: string, text: string, shown: boolean) => {
    const wrong = inField(action, line),
      id = `${action}-${line}`,
      value = wrong ? draft!.text : text;
    return `<label${shown ? "" : ' class="alone"'} for="${id}">${h(label)}</label>
      <textarea class="field" id="${id}" name="text" rows="${Math.max(2, Math.ceil(value.length / 58))}" required${wrong ? ` aria-invalid="true" aria-describedby="${id}-problem" autofocus` : ""}>
${h(value)}</textarea>
      ${wrong ? `<p class="problem" id="${id}-problem" role="alert">${h(problem(action === "add"))}</p>` : ""}
      <button type="submit" class="main">${h(t("edit.save"))}</button>`;
  };

  const write =
    !state.quizMatches && state.aiReady && !state.running
      ? `<form method="post" action="/manager/quizzes" class="write">${hidden("buildingId", b.id)}${hidden("requestId", requestId())}<button type="submit">${h(t("questions.write"))}</button></form>`
      : "";
  const progress = `<a href="/manager/quizzes?building=${encodeURIComponent(b.id)}">${h(t("edit.running.link"))}</a>`;
  const quiz = state.quizMatches ? "edit.quiz.fits" : state.running ? "edit.running.saved" : "questions.old";

  const changed = state.saved && state.before != null ? differences(state.before, state.text) : [];
  const saved = (first: boolean, out: Difference[]) =>
    `<div class="saved"${first ? ' id="saved" role="status"' : ""}>${out.map((row) => `<p>${h(t("edit.removed"))} <del>${h(row.was)}</del></p>`).join("")}
      ${
        first
          ? `<div><p><strong>${h(t("edit.saved"))}</strong></p>${state.canUndo ? small("undo", t("edit.undo")) : ""}</div>
      <div><p>${h(t(quiz))}${!state.quizMatches && state.running ? ` ${progress}` : ""}</p>${write}</div>`
          : ""
      }</div>`;
  // The message stands once, at the first change. A rule that is gone is named under its heading.
  let told = false;
  const once = (out: Difference[] = []) => {
    const first = !told;
    told = true;
    return first || out.length ? saved(first, out) : "";
  };

  const list = parts
    .map((part, i) => {
      const rules = part.rules
        .map((rule) => {
          const change = changed.find((row) => row.line === rule.line),
            open = inField("change", rule.line);
          return `<li${change ? ' class="new"' : ""}><p class="text" id="rule-${rule.line}">${change ? marked(change) : h(rule.text)}</p>
          <details class="edit"${open ? " open" : ""}><summary aria-describedby="rule-${rule.line}"><span class="begin">${h(t("edit.change"))}</span><span class="keep">${h(t("edit.keep"))}</span></summary>
            ${form("change", rule.line, field("change", rule.line, t("edit.rule"), rule.text, false))}
            ${form("remove", rule.line, `<button type="submit" class="plain">${h(t("edit.remove"))}</button>`)}
          </details>${change ? once() : ""}</li>`;
        })
        .join("");
      const out = changed.filter((row) => row.line === undefined && row.part === part.title);
      const add =
        part.line < 0 || (part.level === 1 && parts.length > 1)
          ? ""
          : `<details class="edit add"${inField("add", part.line) ? " open" : ""}><summary><span class="begin">${h(t("edit.add"))}</span><span class="keep">${h(t("edit.add.keep"))}</span></summary>
          ${form("add", part.line, field("add", part.line, t("edit.new", { part: part.title }), "", true))}</details>`;
      return `<section id="part-${i + 1}">${part.title ? `<h2>${h(part.title)}</h2>` : ""}<ul role="list">${rules}</ul>${out.length ? once(out) : ""}${add}</section>`;
    })
    .join("");
  // Nothing on the page to put it beside: after a version was brought back that only differs in its headings, say.
  const above = state.saved && !told ? once(changed.filter((row) => row.line === undefined)) : "";

  const last =
    !state.saved && state.savedAt
      ? `<div class="last"><p>${h(t("edit.last", { time: on.full(state.savedAt) }))}</p>${state.canUndo ? small("undo", t("edit.undo.last")) : ""}</div>`
      : "";
  const waiting =
    !state.saved && state.running
      ? `<p class="notice">${h(t("edit.running"))} ${progress}</p>`
      : !state.saved && !state.quizMatches
        ? `<div class="last"><p>${h(t("questions.old"))}</p>${write}</div>`
        : "";
  const contents =
    parts.length > 2
      ? `<nav class="contents" aria-label="${h(t("edit.parts"))}">${parts.map((part, i) => (part.title && part.level > 1 ? `<a href="#part-${i + 1}">${h(part.title)}</a>` : "")).join("")}</nav>`
      : "";

  const page = staffPage(
    b.id,
    "rules",
    t("edit.title", { building: b.name }),
    "",
    `${alert}<p class="how">${h(t("edit.how"))}</p>${last}${waiting}${above}
    <div class="editor">${contents}<div class="page">${list}</div></div>
    ${versions()}`,
  );
  return page.replace("</head>", '<link rel="stylesheet" href="/staff-rules.css"></head>');

  function versions() {
    if (!state.history?.length) return "";
    const items = state.history
      .map((version, i) => {
        const name = [version.original ? t("edit.history.original") : "", version.at ? on.full(version.at) : ""]
          .filter(Boolean)
          .join(", ");
        const other = version.text === undefined ? [] : differences(state.text, version.text),
          more = other.length - 3;
        return `<li><h3 id="version-${i}">${h(name)}</h3>
          ${other
            .slice(0, 3)
            .map(
              (row) =>
                `<p>${row.now === undefined ? `<del>${h(row.was)}</del>` : `${h(t("edit.history.then"))} ${marked(row)}`}</p>`,
            )
            .join("")}
          ${more > 0 ? `<p class="quiet">${h(t(more === 1 ? "edit.history.more.one" : "edit.history.more", { n: more }))}</p>` : ""}
          ${version.text === undefined ? "" : `<details><summary>${h(t("edit.history.read"))}</summary><div class="version-text">${renderRules(version.text)}</div></details>`}
          ${form("restore", undefined, `${hidden("restoreVersion", version.version)}<button type="submit" aria-describedby="version-${i}">${h(t("edit.history.back"))}</button>`)}</li>`;
      })
      .join("");
    return `<details class="versions" id="versions"${state.historyOpen ? " open" : ""}><summary>${h(t("edit.history"))}</summary><p>${h(t("edit.history.what"))}</p><ol role="list">${items}</ol>${
      state.historyBefore
        ? `<a href="/manager/rules?building=${encodeURIComponent(b.id)}&amp;before=${encodeURIComponent(state.historyBefore)}#versions">${h(t("edit.history.older"))}</a>`
        : ""
    }</details>`;
  }
}

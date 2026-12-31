import MarkdownIt from "markdown-it";
import { normalizeQuote } from "./quizzes.ts";
import { wholeRule } from "./whole-rule.ts";
import { config } from "./config.ts";
import { shownText } from "./rule-changes.ts";

const markdown = new MarkdownIt({ html: false, linkify: false }).disable("image");
// Every heading gets an address, so another page can point to it.
markdown.core.ruler.push("part_ids", (state) => {
  let n = 0;
  for (const token of state.tokens) if (token.type === "heading_open") token.attrSet("id", `part-${++n}`);
});
export const renderRules = (source: string) => markdown.render(source);

/** The address of the first heading these words name, or of the first one they stand under. '' if they aren't on the page. */
export function partAbout(source: string, words: string[]): string {
  const named = new RegExp(`\\b(${words.join("|")})\\b`, "i"),
    tokens = markdown.parse(source, {});
  let part = "",
    under = "";
  for (const [i, token] of tokens.entries()) {
    if (token.type === "heading_open") {
      part = String(token.attrGet("id"));
      if (token.tag !== "h1" && named.test(tokens[i + 1].content)) return part;
    } else if (token.type === "inline" && !under && named.test(token.content)) under = part;
  }
  return under;
}

type RulePart = { title: string; rules: string[] };
const recentPages = new Map<string, RulePart[]>();

/** The desk asks about the same page for many guests. Keep its parsed, expanded rules once, for at most two pages. */
function pageRules(source: string): RulePart[] {
  const cached = recentPages.get(source);
  if (cached) {
    recentPages.delete(source);
    recentPages.set(source, cached);
    return cached;
  }
  const tokens = markdown.parse(source, {}),
    parts: RulePart[] = [{ title: "", rules: [] }],
    expanded = new Map<string, string>();
  const expand = (sentence: string) => {
    const known = expanded.get(sentence);
    if (known !== undefined) return known;
    const rule = wholeRule(source, sentence);
    expanded.set(sentence, rule);
    return rule;
  };
  let list = 0;
  tokens.forEach((token, i) => {
    if (token.type === "list_item_open") list++;
    if (token.type === "list_item_close") list--;
    if (token.type !== "inline") return;
    const text = normalizeQuote(token.content.includes("~~") ? shownText(token) : token.content);
    if (!text) return;
    if (tokens[i - 1].type === "heading_open") parts.push({ title: tokens[i - 1].tag === "h1" ? "" : text, rules: [] });
    else if (list) parts.at(-1)?.rules.push(text);
    else parts.at(-1)?.rules.push(...[...sentences.segment(text)].map((s) => s.segment.trim()).map(expand));
  });
  if (recentPages.size === 2) recentPages.delete(recentPages.keys().next().value!);
  recentPages.set(source, parts);
  return parts;
}

/** What the page says about a topic. A single-topic heading includes its whole section; mixed headings and unnamed sections keep the sentences that name it. */
export function rulesAbout(source: string, words: string[]): string[] {
  const named = new RegExp(`\\b(${words.join("|")})\\b`, "i"),
    parts = pageRules(source);
  const matching = parts.map((part) => {
    const mixed =
      config.topics.filter(
        (topic) => topic.id !== "other" && new RegExp(`\\b(${topic.words.join("|")})\\b`, "i").test(part.title),
      ).length > 1;
    return {
      ...part,
      rules: named.test(part.title) && !mixed ? part.rules : part.rules.filter((rule) => named.test(rule)),
    };
  });
  const about = matching.filter((part) => part.rules.length),
    under = about.filter((part) => named.test(part.title)),
    headed = about.filter((part) => part.title);
  const rules = [
    ...new Set((under.length ? under : (headed.length ? headed : about).slice(0, 1)).flatMap((part) => part.rules)),
  ];
  // A sentence that only makes sense with the one before it brings that one along: then it doesn't stand alone as well.
  return rules.filter((rule) => !rules.some((other) => other !== rule && other.includes(rule)));
}

export type Part = { id: string; title: string; /** Some of it was told, but not all. */ some: boolean };
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

/** What the house says about a topic beyond what was told already, without repeating fragments. */
export function rulesLeft(source: string, words: string[], told: string[]): string[] {
  const known = told.map(normalizeQuote),
    said = (rule: string) => known.some((k) => k.includes(normalizeQuote(rule)));
  return [
    ...new Set(
      rulesAbout(source, words).flatMap((rule) => {
        const all = [...sentences.segment(rule)].map((s) => s.segment.trim()).filter(Boolean),
          open = all.filter((s) => !said(s));
        return open.length === all.length ? [rule] : open.map((s) => wholeRule(source, s));
      }),
    ),
  ].filter((rule) => !said(rule));
}
/** The headings of a rules page under which something stands that `told` (whole sentences) doesn't say. A list item counts as one rule, in running text each sentence does. */
export function partsNotTold(source: string, told: string[]): Part[] {
  const parts: { id: string; title: string; rules: string[] }[] = [],
    known = told.map(normalizeQuote);
  const tokens = markdown.parse(source, {});
  let list = 0,
    row: string[] | null = null;
  tokens.forEach((token, i) => {
    if (token.type === "list_item_open") list++;
    if (token.type === "list_item_close") list--;
    if (token.type === "tr_open") row = [];
    if (token.type === "tr_close") {
      parts.at(-1)?.rules.push(row!.join(" "));
      row = null;
    }
    if (token.type !== "inline") return;
    if (tokens[i - 1].type === "heading_open")
      parts.push({
        id: String(tokens[i - 1].attrGet("id")),
        title: normalizeQuote(
          token
            .children!.filter((c) => c.content)
            .map((c) => c.content)
            .join(""),
        ),
        rules: [],
      });
    else {
      const text = normalizeQuote(token.content.includes("~~") ? shownText(token) : token.content);
      if (!text) return;
      if (row) row.push(text);
      else if (list) parts.at(-1)?.rules.push(text);
      else parts.at(-1)?.rules.push(...[...sentences.segment(text)].map((s) => s.segment.trim()));
    }
  });
  // The first heading is the page's title, with a welcome under it.
  if (tokens.find((token) => token.type === "heading_open")?.tag === "h1") parts.shift();
  return parts.flatMap(({ id, title, rules }) => {
    const open = rules.filter((rule) => !known.some((k) => rule.includes(k) || k.includes(rule))).length;
    return open ? [{ id, title, some: open < rules.length }] : [];
  });
}

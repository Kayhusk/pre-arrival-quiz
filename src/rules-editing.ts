import MarkdownIt from "markdown-it";
import { AppError, config } from "./config.ts";

const markdown = new MarkdownIt({ html: false, linkify: false }).disable("image");
export type EditorBlock = { line: number; endLine: number; kind: "heading" | "rule"; level?: number; text: string };
type Token = ReturnType<typeof markdown.parse>[number];
const words = (token: Token): string =>
  (token.children ?? [])
    .map((t) => (t.type === "softbreak" || t.type === "hardbreak" ? " " : t.children ? words(t) : t.content))
    .join("");

/** Source maps come from the same Markdown parser that renders the page. */
export function editorBlocks(text: string): EditorBlock[] {
  const tokens = markdown.parse(text, {}),
    blocks: EditorBlock[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i],
      previous = tokens[i - 1];
    if (token.type !== "inline" || !previous || !["heading_open", "paragraph_open"].includes(previous.type)) continue;
    const map = previous.map ?? token.map;
    if (!map) continue;
    const heading = previous.type === "heading_open";
    blocks.push({
      line: map[0],
      endLine: map[1],
      kind: heading ? "heading" : "rule",
      ...(heading ? { level: Number(previous.tag.slice(1)) } : {}),
      text: words(token),
    });
  }
  return blocks;
}

function field(value: string) {
  if (typeof value !== "string" || value.includes("\0"))
    throw new AppError(400, "rule_format", "Use plain text for this rule.");
  const text = value.replace(/\s+/gu, " ").trim();
  if (!text) throw new AppError(400, "rule_empty", "Write the rule before saving it.");
  if (/^#{1,6}(?:\s|$)/.test(text) || /<\/?[a-z][^>]*>/i.test(text))
    throw new AppError(400, "rule_format", "Use the words of the rule, without a heading or HTML.");
  if (Buffer.byteLength(text) > config.rulesEditor.ruleLimitBytes)
    throw new AppError(413, "rule_too_long", "That rule is too long.");
  return text;
}

function keepBold(raw: string, next: string) {
  for (const match of raw.matchAll(/\*\*([^*]+)\*\*/g)) {
    const before = raw.slice(0, match.index).replaceAll("**", ""),
      after = raw.slice(match.index + match[0].length).replaceAll("**", "");
    if (next.startsWith(before) && next.endsWith(after) && next.length >= before.length + after.length) {
      const middle = next.slice(before.length, next.length - after.length);
      return raw.slice(0, match.index) + "**" + middle + "**" + raw.slice(match.index + match[0].length);
    }
  }
  return next;
}

export function validRulesText(text: string) {
  if (Buffer.byteLength(text) > config.generation.sourceLimitBytes)
    throw new AppError(413, "rules_too_large", "The rules page is too large.");
  if (
    !text.trim() ||
    text.includes("\0") ||
    /<\/?[a-z][^>]*>/i.test(text) ||
    !editorBlocks(text).some((b) => b.kind === "rule")
  )
    throw new AppError(400, "rule_format", "Keep at least one rule, in plain text or Markdown.");
  return text;
}

export function editRulesText(source: string, action: "change" | "add" | "remove", line: number, value = "") {
  const blocks = editorBlocks(source),
    block = blocks.find((b) => b.line === line);
  if (
    !block ||
    !Number.isSafeInteger(line) ||
    line < 0 ||
    (action === "add" ? block.kind !== "heading" : block.kind !== "rule")
  )
    throw new AppError(400, "rule_format", "Choose a rule or heading from this page.");
  const lines = source.split("\n");
  if (action === "remove") lines.splice(block.line, block.endLine - block.line);
  else {
    const next = field(value);
    if (action === "change") {
      if (next.normalize("NFC") === block.text.replace(/\s+/gu, " ").trim().normalize("NFC")) return source;
      const first = lines[block.line],
        prefix = /^(\s*(?:(?:[-*+]|\d+[.)])\s+|(?:>\s*)+)?)/.exec(first)![0];
      const old = lines.slice(block.line, block.endLine).join(" ").slice(prefix.length).replace(/\r$/, "");
      lines.splice(
        block.line,
        block.endLine - block.line,
        prefix + keepBold(old, next) + (first.endsWith("\r") ? "\r" : ""),
      );
    } else {
      const end =
        blocks.find((b) => b.kind === "heading" && b.line > block.line && b.level! <= block.level!)?.line ??
        lines.length;
      let insert = end;
      while (insert > block.endLine && !lines[insert - 1].trim()) insert--;
      lines.splice(insert, 0, "- " + next);
    }
  }
  return validRulesText(lines.join("\n"));
}

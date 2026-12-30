import { normalizeQuote } from "./quizzes.ts";

/** Sentences that only make sense after the one before: "It stops working at check-out time." These are the ways English does that; a page in another language keeps its sentences as they are. */
const leans = [
  /^(it|its|they|their|this|that|these|those|he|she|instead|otherwise|then|if so|if not|the (first|second|third|former|latter|same)|both|neither)\b/i,
  /\b(before|after|until|by) (that|then)\b/i,
];
export const leansOnTheOneBefore = (sentence: string) => leans.some((pattern) => pattern.test(sentence));
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const pages = new Map<string, string[][]>();

/** The page as blocks of sentences: a list item or a paragraph is one block, a heading ends it. */
function blocks(page: string): string[][] {
  const known = pages.get(page);
  if (known) return known;
  const out: string[] = [];
  let open = false;
  for (const line of page.split("\n")) {
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      out.push(item[1]);
      open = false;
    } // A list item ends with its line.
    else if (!line.trim() || /^\s*#{1,6}\s/.test(line)) open = false;
    else if (open) out[out.length - 1] += ` ${line}`;
    else {
      out.push(line);
      open = true;
    }
  }
  const split = out.map((block) =>
    [...sentences.segment(normalizeQuote(block))].map((s) => s.segment.trim()).filter(Boolean),
  );
  if (pages.size > 50) pages.clear();
  pages.set(page, split);
  return split;
}

/** The whole sentence or sentences a quote comes from, with what stands before if they can't be understood alone. Word for word from the page; the quote itself if it isn't on it. */
export function wholeRule(page: string, quote: string): string {
  const wanted = normalizeQuote(quote);
  if (!wanted) return wanted;
  for (const block of blocks(page)) {
    const text = block.join(" "),
      at = text.indexOf(wanted);
    if (at < 0) continue;
    let from = 0,
      position = 0,
      to = block.length - 1;
    for (const [i, sentence] of block.entries()) {
      if (position <= at) from = i;
      if (position < at + wanted.length) to = i;
      position += sentence.length + 1;
    }
    while (from > 0 && leansOnTheOneBefore(block[from])) from--;
    return block.slice(from, to + 1).join(" ");
  }
  return wanted;
}

/** Quotes as whole rules, none said twice: what stands inside another one falls away. */
export function wholeRules(page: string, quotes: string[]): string[] {
  const all = [...new Set(quotes.map((quote) => wholeRule(page, quote)))];
  return all.filter((rule, i) => !all.some((other, j) => i !== j && other.includes(rule)));
}

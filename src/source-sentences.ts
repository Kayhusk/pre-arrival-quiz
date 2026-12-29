import { normalizeQuote } from "./quizzes.ts";

export function wholeSourceSentences(page: string) {
  const paragraphs: string[] = [],
    items: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) paragraphs.push(normalizeQuote(paragraph.join(" ")));
    paragraph = [];
  };
  for (const line of page.split("\n")) {
    if (!line.trim() || /^\s*#{1,6}\s/.test(line)) {
      flush();
      continue;
    }
    const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/);
    if (item) {
      flush();
      items.push(normalizeQuote(item[1]));
    } else paragraph.push(line);
  }
  flush();
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  return [
    ...new Set([
      ...items,
      ...[...paragraphs, ...items].flatMap((p) => [...segmenter.segment(p)].map((s) => s.segment.trim())),
    ]),
  ];
}

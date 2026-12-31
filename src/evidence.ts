import type { Question, QuestionResult, Quiz } from "./model.ts";
import { normalizeQuote } from "./quizzes.ts";
import { pageRules } from "./rule-changes.ts";

/** One source of evidence for the guest, desk and copied message, including context needed to act. */
export function ruleEvidence(question: Question, result?: QuestionResult): string[] {
  const ids = [...question.correctOptionIds, ...(result?.wrongOptionIds ?? [])];
  const shown = [...new Set([...(question.contextQuotes ?? []), ...question.quotes].map(normalizeQuote))];
  // Words that already stand in a sentence above aren't said twice.
  for (const quote of question.options.filter((o) => ids.includes(o.id)).map((o) => normalizeQuote(o.quote)))
    if (
      ![...segments.segment(quote)].every(({ segment }) =>
        shown.some((s) => s.includes(segment.trim().replace(/[.!?]$/, ""))),
      )
    )
      shown.push(quote);
  return shown;
}
const segments = new Intl.Segmenter("en", { granularity: "sentence" });

/** Costliest rule first. Rules under one heading stay together, and what can't come at all stands before what has to be arranged: with a van that is too tall there is nothing to book. */
export function inReadingOrder(quiz: Quiz, questions: Question[]): Question[] {
  const weight = (q: Question) => quiz.weights[quiz.questions.indexOf(q)];
  const heading = (q: Question) => Math.max(...questions.filter((o) => o.section === q.section).map(weight));
  const limit = (q: Question) =>
    (quiz.generation?.checked?.find((c) => c.question.id === q.id)?.arrivalVerdict.probabilities.bring ?? 0) >= 0.5
      ? 1
      : 0;
  return questions.toSorted((a, b) => heading(b) - heading(a) || limit(b) - limit(a) || weight(b) - weight(a));
}

/** Which sentences are on this page, word for word. */
export function onPage(rulesText: string) {
  const page = normalizeQuote(
    rulesText.includes("~~")
      ? pageRules(rulesText)
          .map((line) => line.text)
          .join(" ")
      : rulesText,
  );
  return (sentence: string) => page.includes(normalizeQuote(sentence));
}

export function needsCorrection(result: QuestionResult): boolean {
  return result.unsure || result.leftOpen || result.wrongOptionIds.length > 0 || result.missedOptionIds.length > 0;
}

import type { Question, QuestionResult } from './model.ts';
import { normalizeQuote } from './quizzes.ts';

/** One source of evidence for the guest, desk and copied message, including context needed to act. */
export function ruleEvidence(question: Question, result?: QuestionResult): string[] {
  const ids = [...question.correctOptionIds, ...(result?.wrongOptionIds ?? [])];
  return [...new Set([
    ...(question.contextQuotes ?? []), ...question.quotes,
    ...question.options.filter(o => ids.includes(o.id)).map(o => o.quote),
  ].map(normalizeQuote))];
}

/** Which sentences are on this page, word for word. */
export function onPage(rulesText: string) {
  const page = normalizeQuote(rulesText);
  return (sentence: string) => page.includes(normalizeQuote(sentence));
}

export function needsCorrection(result: QuestionResult): boolean {
  return result.unsure || result.leftOpen || result.wrongOptionIds.length > 0 || result.missedOptionIds.length > 0;
}

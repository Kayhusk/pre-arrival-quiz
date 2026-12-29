import type { Question, Quiz } from "./model.ts";
import { normalizeQuote } from "./quizzes.ts";
import { evidenceOf, matchRules, overlap, rulesFromQuizzes } from "./rule-registry.ts";
import { wholeSourceSentences } from "./source-sentences.ts";

const flat = (s: string) => normalizeQuote(s).toLowerCase();
/** The sentences on the page that hold the words a right answer rests on. */
export function support(question: Question, page: string) {
  const sentences = wholeSourceSentences(page),
    out = new Set<string>();
  for (const option of question.options.filter((o) => question.correctOptionIds.includes(o.id))) {
    const matches = sentences.filter((s) => flat(s).includes(flat(option.quote)));
    for (const sentence of matches.length ? matches : [option.quote]) out.add(flat(sentence));
  }
  return out;
}
/** Two questions in one quiz about the same thing. Two rules can stand in one sentence: then other words decide. */
export function sameRule(a: Question, b: Question, page: string) {
  return a.id === b.id || overlap(evidenceOf(a, page), evidenceOf(b, page)).share >= 0.5;
}
/** For a quiz without the table of rules: the ids earlier quizzes used, by the same proof. */
export function assignRuleIds(questions: Question[], page: string, previous: Quiz[]): Question[] {
  return matchRules(questions, page, rulesFromQuizzes(previous)).questions;
}

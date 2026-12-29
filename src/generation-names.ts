import type { CheckedCandidate } from "./generation-types.ts";
import type { AskedAgain, Learned } from "./learning.ts";
import type { Question } from "./model.ts";
import { judgeLimits } from "./judge-limits.ts";
import { matchRules } from "./rule-registry.ts";
import type { KnownRule, RuleMatch } from "./rule-registry.ts";

/** Asks the second AI whether the right answer of a new question contradicts an old belief: 0 to 1. */
export type Contradiction = (
  truth: string,
  earlierQuestion: string,
  belief: string,
  signal: AbortSignal,
) => Promise<number>;

/** Under which rule each question counts, and which one tests again what guests got wrong. */
export function ruleNames(
  page: string,
  known: KnownRule[],
  learned: Learned[],
  again: AskedAgain[],
  contradiction: Contradiction,
) {
  const retests = new Map<string, Question>(),
    tried = new Set<string>();
  return {
    retested: () => [...retests.keys()],
    notAsked: () => again.filter((a) => !retests.has(a.ruleId)),
    /** A second try that found no place in the set gives the old number back, to the question that is really asked about that rule. */
    release: (ids: string[]) => ids.forEach((id) => retests.delete(id)),
    testsBelief: (question: Question) => [...retests.values()].includes(question),
    /** Somebody who still holds the belief has to get the new question wrong. */
    async find(checked: CheckedCandidate[], signal: AbortSignal) {
      for (const [i, old] of again.entries())
        for (const { question } of checked) {
          const pair = `${old.ruleId} ${question.id}`;
          if (retests.has(old.ruleId) || tried.has(pair) || this.testsBelief(question) || !old.tests(question))
            continue;
          if (old.from === null) {
            retests.set(old.ruleId, question);
            continue;
          }
          tried.add(pair);
          const right = question.options
            .filter((o) => question.correctOptionIds.includes(o.id))
            .map((o) => o.text)
            .join(". ");
          const sure = await contradiction(
            `Question: ${question.prompt} Answer: ${right}`,
            old.from,
            learned[i].wrongPick!,
            signal,
          );
          if (sure >= (learned[i].contradicts ?? 0)) learned[i].contradicts = sure;
          if (sure >= judgeLimits.wholePage) retests.set(old.ruleId, question);
        }
    },
    /** The question that tests an old belief carries the old rule's id, so that before and since count the same mistake. */
    assign(checked: CheckedCandidate[]): { questions: Question[]; matches: Map<string, RuleMatch> } {
      const old = new Map([...retests].map(([id, q]) => [q.id, id]));
      const others = checked.map((c) => c.question).filter((q) => !old.has(q.id));
      const { questions, matches } = matchRules(
        others,
        page,
        known.filter((r) => !retests.has(r.id)),
        [...retests.keys()],
      );
      const named = new Map(questions.map((q, i) => [q.id, { question: q, match: matches[i] }]));
      for (const { question } of checked)
        if (old.has(question.id)) {
          const id = old.get(question.id)!;
          named.set(question.id, { question: { ...question, ruleId: id }, match: { id, how: "known", claimed: id } });
        }
      return {
        questions: checked.map((c) => named.get(c.question.id)!.question),
        matches: new Map([...named].map(([id, n]) => [id, n.match])),
      };
    },
  };
}

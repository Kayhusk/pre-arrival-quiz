import { ruleChanges, type Reader, type RuleChange, type RuleDecision } from "../src/rule-changes.ts";
import type { Stay } from "../src/stay.ts";

// A clerk answers each card. Message tests use Everybody unless the case names other readers.
export function reviewedChanges(
  before: string,
  after: string,
  stay: Stay | null,
  choice: Reader | ((card: RuleChange) => Reader | "unchanged") = "everybody",
  previousAudience?: Reader,
) {
  const decisions = ruleChanges(before, after, null).map((card, i): RuleDecision => {
    const audience = typeof choice === "function" ? choice(card) : choice;
    return {
      ...card.unit,
      id: `choice-${i}`,
      edit: card.id,
      audience,
      readers: audience === "unchanged" ? previousAudience : audience,
      previousAudience,
    };
  });
  return ruleChanges(before, after, stay, decisions);
}

import type { Queries } from "./database.ts";
import type { Candidate } from "./generation-request.ts";
import { toQuestion } from "./generation-question.ts";
import type { Question, Quiz } from "./model.ts";
import type { Evidence } from "./rule-registry.ts";
import { evidenceOf, onPage, overlap } from "./rule-registry.ts";

export type PulledRule = { ruleId: string; evidence: Evidence[] };
/** What the manager took out, with the sentences it rested on. */
export async function pulledRules(db: Queries, buildingId: string): Promise<PulledRule[]> {
  const rows = (
    await db.query<{ definition: Quiz; question_id: string }>(
      "SELECT q.definition,p.question_id FROM pulled_questions p JOIN quiz_versions q ON q.id=p.source_quiz WHERE p.building_id=$1 ORDER BY p.pulled_at,p.question_id",
      [buildingId],
    )
  ).rows;
  return rows.flatMap(({ definition, question_id }) => {
    const question = definition.questions.find((q) => q.id === question_id);
    return question ? [{ ruleId: question.ruleId, evidence: evidenceOf(question, definition.rulesText) }] : [];
  });
}
/** Taken out means out, however the next question about that rule is worded. Once its sentence on the page is changed, it is a rule to ask about again. */
export function takenOut(candidate: Candidate, page: string, pulled: PulledRule[]) {
  if (!pulled.length) return false;
  const evidence = evidenceOf(toQuestion(candidate, false) as Question, page);
  return pulled.some((rule) => overlap(evidence, rule.evidence).share >= 0.5);
}
/** The names the writer is told to leave alone: only rules whose sentences still stand on the page. */
export function namesToLeave(pulled: PulledRule[], page: string) {
  return [...new Set(pulled.filter((rule) => onPage(rule, page)).map((rule) => rule.ruleId))];
}

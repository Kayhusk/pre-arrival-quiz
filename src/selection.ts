import { config } from "./config.ts";
import type { Question } from "./model.ts";

/** Required topics, then severe consequences, learned rules, and remaining rules by cost. */
export function chooseCandidates(
  candidates: Question[],
  limit = config.maxQuestions,
  live = false,
  again: string[] = [],
  mustAsk: string[] = config.buildings[0].mustAsk,
): Question[] {
  const cost = (q: Question) =>
    live
      ? Math.max(0, ...(q.consequences ?? []).map((c) => config.generation.consequenceCosts[c] ?? 0))
      : Number(q.consequences?.some((c) => config.selection.costlyConsequences.includes(c)) ?? false);
  const ranked = candidates.slice().sort((a, b) => cost(b) - cost(a));
  const selected = new Set<Question>();
  for (const topic of mustAsk) {
    if ([...selected].some((q) => q.topics?.includes(topic))) continue;
    const question = ranked.find((q) => q.topics?.includes(topic));
    if (question) selected.add(question);
  }
  if (selected.size > limit) throw new Error("The quiz limit cannot cover the required topics.");
  if (live)
    for (const question of ranked.filter((q) =>
      q.consequences?.some((c) => config.selection.protectedConsequences.includes(c)),
    )) {
      if (selected.size >= limit) break;
      selected.add(question);
    }
  for (const id of again) {
    const question = ranked.find((q) => q.ruleId === id);
    if (question && selected.size < limit) selected.add(question);
  }
  if (live && ![...selected].some((q) => q.correctOptionIds.length === 2)) {
    const multi = ranked.find((q) => q.correctOptionIds.length === 2);
    if (multi && selected.size < limit) selected.add(multi);
  }
  for (const question of ranked) {
    if (selected.size >= limit) break;
    selected.add(question);
  }
  // Preserve the authored order: later questions carry more weight. This order is frozen in the version.
  const chosen = candidates.filter((q) => selected.has(q));
  return live ? chosen.sort((a, b) => cost(a) - cost(b)) : chosen;
}

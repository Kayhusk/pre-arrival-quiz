import { config } from './config.ts';
import type { Question } from './model.ts';

/** Accept checked candidates only. Cover the named topics present on this page, then costly rules, then the rest. */
export function chooseCandidates(candidates: Question[], limit = config.maxQuestions): Question[] {
  const cost = (q: Question) => Number(q.consequences?.some(c=>config.selection.costlyConsequences.includes(c)) ?? false);
  const ranked = candidates.slice().sort((a,b)=>cost(b)-cost(a));
  const selected = new Set<Question>();
  for (const topic of config.selection.requiredTopics) {
    if ([...selected].some(q=>q.topics?.includes(topic))) continue;
    const question = ranked.find(q=>q.topics?.includes(topic));
    if (question) selected.add(question);
  }
  if (selected.size > limit) throw new Error('The quiz limit cannot cover the required topics.');
  for (const question of ranked) { if (selected.size >= limit) break; selected.add(question); }
  // Preserve the authored order: later questions carry more weight. This order is frozen in the version.
  return candidates.filter(q=>selected.has(q));
}

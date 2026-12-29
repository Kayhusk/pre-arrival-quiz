import { config, getBuilding } from "./config.ts";
import { normalizeQuote } from "./quizzes.ts";
export function topicsIn(text: string) {
  return config.topics.filter((t) => t.words.some((word) => new RegExp(word, "i").test(normalizeQuote(text))));
}
export function requiredTopics(buildingId: string, page: string) {
  const present = new Set(topicsIn(page).map((t) => t.id));
  return getBuilding(buildingId).mustAsk.filter((id) => present.has(id));
}

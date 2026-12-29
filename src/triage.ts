import type { Question, QuestionResult } from "./model.ts";
import { topicsOf, type Applies } from "./stay.ts";
import { config } from "./config.ts";

/** What the guest pressed under a topic on the result page. */
export type Reply = "works" | "help";
/** Why the desk has to talk to a guest about a rule. The page puts it into words, nothing reads those words back. */
export type Reason = "help" | "arrange" | "costly" | "changed";
/** contact: somebody has to do something. tell: worth a word, nothing depends on it. quiet: the guest knows it and the desk still has to arrange it. */
export type Place = { place: "contact"; reason: Reason } | { place: "tell" | "quiet" | "none" };
export type Facts = {
  question: Partial<Pick<Question, "beforeArrival" | "consequences" | "topics" | "quotes" | "section">>;
  result: Pick<QuestionResult, "wrongOptionIds" | "missedOptionIds" | "unsure" | "leftOpen">;
  applies: Applies;
  reply: Reply | null;
  /** The guest was told something that is no longer on the rules page. */ changed: boolean;
};

/** Half right is not missed. */
export const isMissed = (result: Facts["result"]) =>
  result.unsure || result.leftOpen || result.wrongOptionIds.length > 0;
export const isHalf = (result: Facts["result"]) => !isMissed(result) && result.missedOptionIds.length > 0;
/** A question that says nothing about its consequences is taken as costly, so that nothing is lost in silence. */
const can = ({ consequences }: Facts["question"], kinds: string[] | null) =>
  !consequences?.length || consequences.some((c) => (kinds ? kinds.includes(c) : c !== "none"));
const severe = ["losing-stay", "lockout", "towing"];

/** One rule of one guest. "I need help" isn't decided here: it belongs to a topic and always reaches the desk. */
export function placeOf({ question, result, applies, reply, changed }: Facts): Place {
  if (applies === "no") return { place: "none" };
  // About a second car or a late arrival, and this guest has neither.
  if (applies === "unlikely") return { place: (isMissed(result) && can(question, null)) || changed ? "tell" : "none" };
  // Whatever isn't said about a question counts as something to arrange, so that nothing is lost in silence.
  const arrange = question.beforeArrival ?? true,
    missed = isMissed(result) || (applies === "yes" && arrange && isHalf(result));
  if (changed && arrange) return { place: "contact", reason: "changed" };
  if (missed) {
    // "Works for me" is no booking: what has to be arranged stays until somebody has arranged it.
    if (arrange) return { place: "contact", reason: "arrange" };
    if (applies === "yes" && can(question, null) && reply !== "works") return { place: "contact", reason: "costly" };
    return { place: can(question, null) ? "tell" : "none" };
  }
  if (changed || (isHalf(result) && (arrange || can(question, severe)))) return { place: "tell" };
  const brings = topicsOf({ ...question, quotes: question.quotes ?? [] }, config.topics).some((id) =>
    config.topics.some((topic) => topic.id === id && topic.stay && !topic.stay.onlyAdds),
  );
  return { place: applies === "yes" && arrange && brings ? "quiet" : "none" };
}

/** What a rule can cost this guest, for the order of the message. What probably doesn't concern them comes last. */
export const riskOf = (question: Pick<Question, "consequences">, applies: Applies) =>
  applies === "unlikely"
    ? -1
    : question.consequences?.length
      ? Math.max(...question.consequences.map((c) => config.generation.consequenceCosts[c] ?? 1))
      : 1;

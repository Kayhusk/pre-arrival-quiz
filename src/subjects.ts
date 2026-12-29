import { config } from "./config.ts";
import { topicsOf } from "./stay.ts";

// What a rule is about, in one drawing from public/subjects.svg and one word. "house" is the neutral answer.
export type RuleText = { quotes: string[]; section?: string; topics?: string[] };
const topicOf = (rule: RuleText) => {
  const [id] = topicsOf(rule, config.topics);
  return config.topics.find((topic) => topic.id === id);
};
export const subjectFor = (rule: RuleText): string => topicOf(rule)?.drawing ?? "house";
export const subjectName = (rule: RuleText): string => topicOf(rule)?.name ?? rule.section ?? "House rules";
/** A topic's name inside a sentence: "parking". */
export const topicInSentence = (id: string) => {
  const name = config.topics.find((topic) => topic.id === id)?.name ?? id;
  return name.charAt(0).toLowerCase() + name.slice(1);
};
export const subjectImage = (rule: RuleText, size: number) =>
  `<img class="subject" src="/subjects.svg#${subjectFor(rule)}" alt="" width="${size}" height="${size}">`;

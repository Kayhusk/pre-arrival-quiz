import type { Question } from "./model.ts";
import { normalizeQuote } from "./quizzes.ts";

/** A topic as the settings describe it. Only a topic with `stay` is asked about in "Your stay". */
export type Topic = {
  id: string;
  name: string;
  words: string[];
  stay?: {
    ask: string;
    /** How the desk reads a yes: "Coming by car". */ says: string;
    /** A second kind of yes, where the number matters: "More than one", and what the first is called then: "One car". */ more?: {
      one: string;
      more: string;
      says: string;
    };
    /** A "no" switches nothing off: the rules on checking in go for whoever comes at 4 PM too. */ onlyAdds?: boolean;
  };
};
export type StayAnswer = "yes" | "more" | "no" | "unsure";
/** What a guest said about the trip, with the words as they stood then. A topic that isn't in it was never answered. */
export type Stay = Record<string, { ask: string; says: string; answer: StayAnswer }>;
/** Does a rule concern this guest? 'maybe' whenever nobody has said so, 'unlikely' when it is about something this guest didn't plan (a second car, arriving at night). */
export type Applies = "yes" | "maybe" | "unlikely" | "no";

const answers: readonly string[] = ["yes", "more", "no", "unsure"];
export const isStayAnswer = (value: unknown, topic: Topic): value is StayAnswer =>
  typeof value === "string" && answers.includes(value) && (value !== "more" || !!topic.stay?.more);
export const isYes = (answer: StayAnswer | null | undefined) => answer === "yes" || answer === "more";
const words = (topic: Topic) => new RegExp(`\\b(${topic.words.join("|")})\\b`, "i"),
  mentions = (topic: Topic, text: string) => words(topic).test(text);

/** The trip questions for a rules page: only topics it has something to say about. */
export const stayQuestions = (topics: Topic[], rulesText: string) =>
  topics.filter((topic) => topic.stay && mentions(topic, rulesText));

/** Which topics a question is about. A quiz from before the list had an entry for it says "other" or nothing: its heading decides if that names one topic, else whatever its own words name first. A smoking area "behind the parking lot" is not about parking, a deposit "held at check-in" not about arriving. */
export function topicsOf(
  question: { quotes: string[]; section?: string; topics?: string[] },
  topics: Topic[],
): string[] {
  const real = topics.filter((topic) => topic.id !== "other"),
    named = (question.topics ?? []).filter((id) => real.some((topic) => topic.id === id));
  if (named.length) return named;
  const heading = real.filter((topic) => mentions(topic, question.section ?? "")),
    text = question.quotes.join(" ");
  const first = (from: Topic[]) =>
    from
      .map((topic) => ({ topic, at: text.search(words(topic)) }))
      .filter(({ at }) => at >= 0)
      .sort((a, b) => a.at - b.at)[0]?.topic;
  const found = heading.length === 1 ? heading[0] : (first(heading.length ? heading : real) ?? heading[0]);
  return found ? [found.id] : [];
}

/** What goes for every guest is never silenced by a "no", and a question with several topics stays on if one of them applies. Whatever is missing or unclear counts as concerning the guest. */
export function appliesTo(question: Question, stay: Stay | null, topics: Topic[]): Applies {
  return tripMatch(
    topicsOf(question, topics),
    stay,
    topics,
    question.everyone ? undefined : question.applicability?.kind,
    question.everyone,
    question.beforeArrival || (question.everyone && question.consequences?.includes("lockout")),
  );
}

export function tripMatch(
  about: string[],
  stay: Stay | null,
  topics: Topic[],
  kind?: string,
  everyone = false,
  arrival = false,
): Applies {
  const said = (id: string) => (stay && Object.hasOwn(stay, id) ? stay[id].answer : null),
    stayOf = (id: string) => topics.find((topic) => topic.id === id)?.stay;
  if (kind === "second-car" || kind === "outside-checkin") {
    const second = kind === "second-car",
      topic = topics.find(({ stay }) => (second ? stay?.more : stay?.onlyAdds)),
      answer = topic ? said(topic.id) : null;
    if (!answer || answer === "unsure") return "maybe";
    if (second) return answer === "more" ? "yes" : answer === "yes" ? "unlikely" : "no";
    return isYes(answer) ? "yes" : "unlikely";
  }
  // "I arrive late" says something about getting in, not about leaving late or the deposit, even where they stand under one topic.
  const reaches = (id: string) => !stayOf(id)?.onlyAdds || arrival;
  if (about.some((id) => isYes(said(id)) && reaches(id))) return "yes";
  return about.length && !everyone && about.every((id) => said(id) === "no" && !stayOf(id)?.onlyAdds) ? "no" : "maybe";
}

/** The questions about arriving outside check-in hours: marked so, or quoting everything the house says about its hours. One sentence alone only says when check-in opens. Any other question on arrival, such as the door code, says nothing about it. */
export const outsideHours = (questions: Question[], hours: string[] = []) =>
  questions.filter(({ applicability, quotes }) => {
    const told = quotes.map(normalizeQuote).join(" ");
    return (
      applicability?.kind === "outside-checkin" ||
      (hours.length > 1 && hours.every((hour) => told.includes(normalizeQuote(hour))))
    );
  });

/** What the guest left out of "Your stay" or isn't sure about, in the desk's words, as far as a yes would mean something to arrange. */
export type Unsaid = { skipped: string[]; unsure: string[]; /** Nothing was answered at all. */ all: boolean };
export function unsaidOf(stay: Stay | null, questions: Question[], topics: Topic[], rulesText: string): Unsaid {
  const asked = stayQuestions(topics, rulesText),
    answer = (topic: Topic) => stay?.[topic.id]?.answer;
  const matters = asked.filter((topic) => {
    const about = questions.filter((q) => topicsOf(q, topics).includes(topic.id));
    return topic.stay!.onlyAdds || !about.length || about.some((q) => q.beforeArrival);
  });
  const says = (some: Topic[]) => some.map((topic) => topic.stay!.says);
  return {
    skipped: says(matters.filter((topic) => !answer(topic))),
    unsure: says(matters.filter((topic) => answer(topic) === "unsure")),
    all: !asked.some(answer),
  };
}

/** Topics the guest said yes to and the quiz has no question about. */
export const notAsked = (stay: Stay | null, questions: Question[], topics: Topic[]) =>
  Object.entries(stay ?? {})
    .filter(([id, said]) => isYes(said.answer) && !questions.some((q) => topicsOf(q, topics).includes(id)))
    .map(([id, said]) => ({ id, ...said }));

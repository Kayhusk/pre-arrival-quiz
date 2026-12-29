import { Store as RuntimeStore } from "../src/store.ts";
import { recordedQuizzes as authoredQuizzes, checkedRecordings as runtimeRecordings } from "../src/quizzes.ts";
import { readRules as ownerRules } from "../src/rules.ts";
import { readFileSync } from "node:fs";
import type { Database } from "../src/database.ts";
import type { Quiz } from "../src/model.ts";
import type { QuizProvider } from "../src/quizzes.ts";
import type { ChoiceReply } from "../src/ai-clients.ts";
import type { Candidate } from "../src/generation-request.ts";
import type { Question } from "../src/model.ts";
// These named cases test stable scoring/navigation traps, independently of new model fixtures.
const saved = JSON.parse(readFileSync("fixtures/recorded-live-0.2.0.json", "utf8")) as Quiz[];
export const readRules = (id: string) => saved.find((q) => q.buildingId === id)?.rulesText ?? ownerRules(id);
export const recordedQuizzes = (reader = readRules) => authoredQuizzes(reader);
export const checkedRecordings = (reader = readRules) => runtimeRecordings(reader);
export class Store extends RuntimeStore {
  constructor(database: string | Database = "memory://", source = readRules, now = () => new Date()) {
    super(database, source, now);
  }
  override async init(
    provider: QuizProvider = { loadCheckedQuizzes: async () => recordedQuizzes() },
    options = { migrations: true },
  ) {
    return super.init(provider, options);
  }
}
export class LiveStore extends Store {
  override async init(
    provider: QuizProvider = { loadCheckedQuizzes: async () => checkedRecordings() },
    options = { migrations: true },
  ) {
    return super.init(provider, options);
  }
}

/** Stored questions the way the writer would hand them in. The recorded ones name a topic only where an earlier version needed it. */
const unnamed: Record<string, string> = { "gym-hours": "gym", "no-smoking": "smoking", "service-animal": "pets" };
export const asWritten = (questions: Question[]): Candidate[] =>
  questions.map((q) => ({
    rule: q.ruleId,
    section: q.section,
    applies: q.condition,
    everyone: q.everyone ?? false,
    topics: q.topics?.length ? q.topics : [unnamed[q.ruleId] ?? "other"],
    pick: "several",
    consequences: (q.consequences ?? ["none"]) as Candidate["consequences"],
    sentences: q.quotes,
    question: q.prompt,
    options: q.options.map((o) => ({ text: o.text, quote: o.quote, right: q.correctOptionIds.includes(o.id) })),
  }));
const visiting = "Visitors are welcome between **9:00 AM and 10:00 PM**.",
  parties = "Parties and events are not allowed in any unit or on the roof terrace.";
/** Harbor Lofts also wants these two topics asked. The recorded quiz is older than that. */
export const visitorsAndParties = (): Candidate[] => [
  {
    rule: "visitor-hours",
    section: "Guests and visitors",
    applies: "If somebody visits you",
    everyone: false,
    topics: ["visitors"],
    pick: "one",
    consequences: ["none"],
    sentences: [visiting],
    question: "Until when can a friend stay with you in the evening?",
    options: [
      { text: "Until 8:00 PM", quote: visiting, right: false },
      { text: "Until 10:00 PM", quote: visiting, right: true },
      { text: "Until midnight", quote: visiting, right: false },
      { text: "Until 11:00 PM", quote: visiting, right: false },
    ],
  },
  {
    rule: "no-parties",
    section: "Guests and visitors",
    applies: "If you have something to celebrate",
    everyone: false,
    topics: ["parties"],
    pick: "one",
    consequences: ["none"],
    sentences: [parties],
    question: "You would like to celebrate a birthday. Where can you do that?",
    options: [
      { text: "On the roof terrace, until it closes", quote: parties, right: false },
      { text: "In your unit, if it stays small", quote: parties, right: false },
      { text: "Not in this building", quote: parties, right: true },
      { text: "In your unit, once the desk knows", quote: parties, right: false },
    ],
  },
];
export const relationKinds = ["supports", "contradicts", "says_nothing"],
  wordingKinds = ["valid", "invalid", "unclear"],
  aboutKinds = ["bring", "arrange", "let_in", "arrival_facts", "behaviour", "leaving", "charges"];
/** The second AI's answer: `sure` on one choice, the rest on another one. */
export const verdict = (choice: string, of: string[], sure = 1): ChoiceReply => ({
  choice,
  confidence: 0.4,
  probabilities: Object.fromEntries(
    of.map((c) => [c, c === choice ? sure : c === of.find((o) => o !== choice) ? 1 - sure : 0]),
  ),
  model: "stub",
  usage: { inputTokens: 12, outputTokens: 6, costUsd: 0.001, costKind: "reported" },
});

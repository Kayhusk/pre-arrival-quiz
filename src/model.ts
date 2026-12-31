export type Option = { id: string; text: string; quote: string };
export type Applicability = { kind: "second-car" | "outside-checkin" | "always" | "unknown"; evidence: string[] };
export type Question = {
  id: string;
  ruleId: string;
  prompt: string;
  options: Option[];
  correctOptionIds: string[];
  quotes: string[];
  contextQuotes?: string[];
  beforeArrival: boolean;
  /** Goes for every guest, so nobody has to say it is about them. */ everyone?: boolean;
  condition: string;
  section: string;
  topics?: string[];
  consequences?: string[];
  pick?: "one" | "several";
  applicability?: Applicability;
};
export type Quiz = {
  id: string;
  buildingId: string;
  rulesHash: string;
  rulesText: string;
  recordedAt: string;
  provenance: string;
  questions: Question[];
  weights: number[];
  settingsSnapshot?: Record<string, unknown>;
  recordedRevision?: number;
  generation?: import("./generation.ts").GenerationReport;
};
export type Answer = { optionIds: string[]; unsure: boolean; leftOpen: boolean };
export type Answers = Record<string, Answer>;
export type QuestionResult = {
  questionId: string;
  ruleId: string;
  score: number;
  missedOptionIds: string[];
  wrongOptionIds: string[];
  unsure: boolean;
  leftOpen: boolean;
};
export type Score = { questions: QuestionResult[]; finalScore: number; weightedTotal: number; weightTotal: number };
export type Arrival = {
  id: string;
  buildingId: string;
  guestName: string;
  arrivalDate: string;
  token: string;
  isDemo?: boolean;
  demoDays?: number | null;
};
export type Attempt = {
  id: string;
  arrivalId: string;
  quizId: string;
  number: number;
  revision: number;
  answers: Answers;
  stay: Stay | null;
  result: Score | null;
  startedAt: string;
  submittedAt: string | null;
};
export type ActionState = {
  messageSentAt: string | null;
  settledAt: string | null;
  outcome: "" | "arranged" | "not_about" | "reopened";
  initials: string;
  sentBy: string;
  settledBy: string;
  revision: number;
};
/** A rule the desk may have to talk about. `knew`: the guest answered it right. */
export type Issue = {
  question: Question;
  result: QuestionResult;
  knew: boolean;
  applies: Applies;
  place: Place;
  works: boolean;
  says: string[];
};
/** `changed`: the page differs from the one this guest's questions were made from. `unreadSince`: the page can't be read, everything stands as on the page from `readAt`. */
export type RulesNote = { changed: boolean; unreadSince: string | null; readAt: string | null; updatesHeld?: boolean };
/** A topic the guest said yes to and no question was about: what the house says on it. */
export type Unasked = {
  id: string;
  says: string;
  rules: string[];
  /** Its address on the rules page. */ part: string;
  works: boolean;
};
export type DeskRow = {
  updates?: import("./store-updates.ts").Updates;
  arrival: Arrival;
  attempt: Attempt | null;
  quiz: Quiz | null;
  /** ask: nothing missed that the desk has to mention, but they didn't say if they bring or do something that has to be arranged. */ state:
    "contact" | "tell" | "quiet" | "ask" | "ok" | "none";
  /** Something to arrange although nothing was missed, and what the guest says about it. "": nothing. "open": not everything about it was asked. */ arrange:
    "" | "open" | "right" | "works";
  issues: Issue[];
  unasked: Unasked[];
  unsaid: Unsaid;
  help: string[];
  stay: string[];
  blank: boolean;
  actions: ActionState;
  message: string;
  messageState: "ready" | "held" | "none";
  rules: RulesNote;
  quizPaused: boolean;
};
/** Not answered: never seen, or passed with Next. */
export const isOpen = (attempt: Attempt, questionId: string) => attempt.answers[questionId]?.leftOpen ?? true;
import type { Applies, Stay, Unsaid } from "./stay.ts";
import type { Place } from "./triage.ts";

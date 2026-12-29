import { existsSync, readFileSync } from "node:fs";
import { chooseCandidates } from "./selection.ts";
import { config, quizSettings } from "./config.ts";
import type { Quiz, Question } from "./model.ts";
import { readRules, sourceHash } from "./rules.ts";
import { t } from "./text.ts";
export { sourceHash } from "./rules.ts";

export const normalizeQuote = (text: string) =>
  text.replace(/\*\*/g, "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
type RecordedQuestion = Omit<Question, "options" | "correctOptionIds"> & {
  options: string[];
  correct: number[];
  optionQuotes: string[];
};
const recorded = JSON.parse(readFileSync("fixtures/recorded.json", "utf8")) as {
  recordedAt: string;
  provenance: string;
  rulesHashes: Record<string, string>;
  quizzes: Record<string, RecordedQuestion[]>;
};

export function validateQuiz(quiz: Quiz): void {
  if (quiz.questions.length < config.minQuestions || quiz.questions.length > config.maxQuestions)
    throw new Error("A quiz needs 5 to 8 questions.");
  const seen = new Set<string>();
  for (const question of quiz.questions) {
    if (seen.has(question.id) || !question.ruleId || !question.condition)
      throw new Error("Question IDs must be unique and each question needs a rule and condition.");
    seen.add(question.id);
    if (question.options.length !== 4 || new Set(question.options.map((o) => o.id)).size !== 4)
      throw new Error("A question needs four distinct options.");
    if (
      new Set(question.correctOptionIds).size !== question.correctOptionIds.length ||
      question.correctOptionIds.length < 1 ||
      question.correctOptionIds.length > config.maxCorrectOptions ||
      question.correctOptionIds.some((id) => !question.options.some((o) => o.id === id))
    )
      throw new Error("Invalid answer key.");
    if (
      !question.quotes.length ||
      question.quotes.some((quote) => !quote.trim() || !normalizeQuote(quiz.rulesText).includes(normalizeQuote(quote)))
    )
      throw new Error(`Quote missing from source: ${question.id}`);
    if (
      question.options.some(
        (o) => !o.quote?.trim() || !normalizeQuote(quiz.rulesText).includes(normalizeQuote(o.quote)),
      )
    )
      throw new Error(`Option evidence missing: ${question.id}`);
    if (question.contextQuotes?.some((quote) => !normalizeQuote(quiz.rulesText).includes(normalizeQuote(quote))))
      throw new Error(`Context missing: ${question.id}`);
  }
  if (quiz.weights.length !== quiz.questions.length || quiz.weights.some((w) => !Number.isFinite(w) || w <= 0))
    throw new Error("Invalid weights.");
}

export function checkedRecordings(readSource = readRules): Quiz[] {
  if (existsSync("fixtures/checked-live.json")) {
    const live = JSON.parse(readFileSync("fixtures/checked-live.json", "utf8")) as Quiz[];
    if (!Array.isArray(live)) throw new Error("Checked live fixtures must be an array of immutable quizzes.");
    return config.buildings.flatMap((b) => {
      try {
        const quiz = live.find((q) => q.buildingId === b.id);
        if (!quiz?.generation || quiz.rulesHash !== sourceHash(readSource(b.id))) return [];
        validateQuiz(quiz);
        return [quiz];
      } catch {
        console.error("recorded_quiz_unavailable", b.id);
        return [];
      }
    });
  }
  return recordedQuizzes(readSource);
}

/** Fixed authored cases remain available for deterministic regression tests. */
export function recordedQuizzes(readSource = readRules): Quiz[] {
  return config.buildings
    .filter((building) => recorded.quizzes[building.id])
    .flatMap((building) => {
      try {
        const rulesText = readSource(building.id);
        const rulesHash = sourceHash(rulesText);
        if (rulesHash !== recorded.rulesHashes[building.id])
          throw new Error("Recorded questions require the exact checked source.");
        const candidates = recorded.quizzes[building.id].map(({ options, correct, optionQuotes, ...q }) => {
          if (optionQuotes?.length !== 4) throw new Error(`Four option quotes required: ${q.id}`);
          return {
            ...q,
            options: options.map((text, i) => ({ id: String.fromCharCode(97 + i), text, quote: optionQuotes[i] })),
            correctOptionIds: correct.map((i) => String.fromCharCode(97 + i)),
          };
        });
        const questions = chooseCandidates(candidates, config.maxQuestions, false, [], building.mustAsk);
        const weights = questions.map((_, i) => config.weightRatio ** i);
        const settingsSnapshot = quizSettings();
        const definitionHash = sourceHash(
          JSON.stringify({ rulesHash, questions, weights, settings: settingsSnapshot }),
        );
        const quiz: Quiz = {
          id: `${building.id}-recorded-${config.recordedRevision}-${definitionHash.slice(0, 12)}`,
          buildingId: building.id,
          rulesHash,
          rulesText,
          recordedAt: recorded.recordedAt,
          provenance: recorded.provenance,
          questions,
          weights,
          settingsSnapshot,
          recordedRevision: config.recordedRevision,
        };
        validateQuiz(quiz);
        return [quiz];
      } catch {
        console.error("recorded_quiz_unavailable", building.id);
        return [];
      }
    });
}

// One seam for later Claude/Jev generation. Only accepted, source-matching quizzes enter storage.
export interface QuizProvider {
  loadCheckedQuizzes(): Promise<Quiz[]>;
}
export const recordedProvider: QuizProvider = {
  async loadCheckedQuizzes() {
    return checkedRecordings();
  },
};

export function guestQuiz(quiz: Quiz) {
  return {
    id: quiz.id,
    buildingId: quiz.buildingId,
    provenance: quiz.provenance,
    recordedAt: quiz.recordedAt,
    questions: quiz.questions.map(({ id, prompt, options, pick }) => ({
      id,
      prompt,
      pick: pick ?? "several",
      instruction: t(pick === "one" ? "guest.q.one" : "guest.q.several"),
      options: options.map(({ id, text }) => ({ id, text })),
    })),
  };
}

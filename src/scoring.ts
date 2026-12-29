import { AppError, config } from "./config.ts";
import type { Answer, Answers, Question, Quiz, Score } from "./model.ts";

export function normalizeAnswer(question: Question, input: unknown): Answer {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new AppError(400, "invalid_answer", "An answer must contain optionIds and unsure.");
  const raw = input as Record<string, unknown>;
  if (
    !Array.isArray(raw.optionIds) ||
    raw.optionIds.some((id) => typeof id !== "string") ||
    typeof raw.unsure !== "boolean"
  )
    throw new AppError(400, "invalid_answer", "Use a list of option IDs and a boolean unsure flag.");
  const ids = raw.optionIds as string[];
  if (new Set(ids).size !== ids.length || ids.some((id) => !question.options.some((option) => option.id === id)))
    throw new AppError(400, "invalid_option", "Those options do not belong to this question.");
  if (question.pick === "one" && ids.length > 1)
    throw new AppError(400, "invalid_answer", "This question takes one option.");
  // Somebody who isn't sure and then picks something has picked something.
  const unsure = raw.unsure && !ids.length;
  return { optionIds: ids.slice().sort(), unsure, leftOpen: !unsure && ids.length === 0 };
}

export function questionScore(question: Question, answer: Answer, maxPoints = config.maxPoints): number {
  if (answer.unsure || answer.leftOpen || !answer.optionIds.length) return 0;
  const right = question.correctOptionIds;
  const selectedRight = answer.optionIds.filter((id) => right.includes(id)).length;
  const selectedWrong = answer.optionIds.length - selectedRight;
  if (right.length === 1) return selectedRight === 1 && selectedWrong === 0 ? maxPoints : 0;
  return (
    maxPoints * Math.max(0, selectedRight / right.length - selectedWrong / (question.options.length - right.length))
  );
}

export function scoreQuiz(quiz: Quiz, answers: Answers): Score {
  if (quiz.weights.length !== quiz.questions.length || quiz.weights.some((w) => !Number.isFinite(w) || w <= 0))
    throw new Error("Invalid frozen quiz weights.");
  const questions = quiz.questions.map((question) => {
    const answer = answers[question.id] ?? { optionIds: [], unsure: false, leftOpen: true };
    return {
      questionId: question.id,
      ruleId: question.ruleId,
      score: questionScore(question, answer, Number(quiz.settingsSnapshot?.maxPoints ?? config.maxPoints)),
      missedOptionIds: question.correctOptionIds.filter((id) => answer.unsure || !answer.optionIds.includes(id)),
      wrongOptionIds: answer.unsure ? [] : answer.optionIds.filter((id) => !question.correctOptionIds.includes(id)),
      unsure: answer.unsure,
      leftOpen: answer.leftOpen,
    };
  });
  const weightTotal = quiz.weights.reduce((a, b) => a + b, 0);
  const weightedTotal = questions.reduce((sum, q, i) => sum + q.score * quiz.weights[i], 0);
  return { questions, weightedTotal, weightTotal, finalScore: weightedTotal / weightTotal };
}

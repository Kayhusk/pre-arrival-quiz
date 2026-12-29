import { idempotent, requestId } from "./idempotency.ts";
import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding } from "./config.ts";
import type { Queries } from "./database.ts";
import type { Question, Quiz } from "./model.ts";
import { normalizeQuote, sourceHash, validateQuiz } from "./quizzes.ts";
import type { Store } from "./store.ts";

// Question and option IDs are local to a version. Shuffling choices must not restore a withdrawn question.
function fingerprint(q: Pick<Question, "prompt" | "options">) {
  const normalized = (s: string) => normalizeQuote(s).toLowerCase();
  return sourceHash(JSON.stringify([normalized(q.prompt), q.options.map((o) => normalized(o.text)).sort()]));
}

export async function assertNotPulled(tx: Queries, quiz: Quiz) {
  const found = await tx.query(
    "SELECT 1 FROM pulled_questions WHERE building_id=$1 AND fingerprint=ANY($2::text[]) LIMIT 1",
    [quiz.buildingId, quiz.questions.map(fingerprint)],
  );
  if (found.rows.length)
    throw new AppError(
      409,
      "question_pulled",
      "This quiz repeats a question you took out. Your current quiz is unchanged.",
    );
}

export function lostTopics(quiz: Quiz, question: Question, required: readonly string[]) {
  return required.filter(
    (id) =>
      question.topics?.includes(id) && !quiz.questions.some((q) => q.id !== question.id && q.topics?.includes(id)),
  );
}

export type Withdrawal = {
  buildingId: string;
  quizId: string;
  questionId: string;
  reason: string;
  acknowledge: boolean;
};
export async function withdraw(
  store: Store,
  input: Withdrawal,
  required: readonly string[],
  key = requestId() as string,
) {
  const { buildingId, quizId, questionId, acknowledge } = input;
  getBuilding(buildingId);
  const reason = input.reason.trim();
  if (!reason) throw new AppError(400, "reason_required", "Say why you are taking this question out.");
  const current = await store.rules(buildingId);
  if (current.cached) throw new AppError(409, "rules_unavailable", "Check the house rules before changing the quiz.");
  const result = await idempotent(store.db, { key, role: "manager", path: "/manager/remove" }, input, async (tx) => {
    const live = (
      await tx.query<{ definition: Quiz }>(
        `SELECT q.definition FROM current_quizzes c
      JOIN quiz_versions q ON c.quiz_id=q.id WHERE c.building_id=$1 FOR UPDATE OF c`,
        [buildingId],
      )
    ).rows[0]?.definition;
    if (!live || live.id !== quizId) {
      throw new AppError(409, "stale_quiz", "The quiz changed. Open the latest questions and check again.");
    }
    if (current.hash !== live.rulesHash)
      throw new AppError(409, "rules_changed", "The rules changed. Make a fresh quiz first.");
    const question = live.questions.find((q) => q.id === questionId);
    if (!question) throw new AppError(404, "question_missing", "This question is no longer in the quiz.");
    if (live.questions.length <= config.minQuestions)
      throw new AppError(
        409,
        "too_few_questions",
        `A quiz needs at least ${config.minQuestions} questions. Make a replacement quiz first.`,
      );
    if (lostTopics(live, question, required).length && !acknowledge)
      throw new AppError(400, "topic_required", "Confirm that the quiz can leave this required topic out.");
    const questions = live.questions.filter((q) => q.id !== questionId);
    const next: Quiz = {
      ...live,
      id: buildingId + "-edited-" + randomUUID(),
      questions,
      weights: questions.map((_, i) => config.weightRatio ** i),
      recordedAt: store.now().toISOString(),
    };
    validateQuiz(next);
    await tx.query("INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4)", [
      next.id,
      buildingId,
      next.rulesHash,
      JSON.stringify(next),
    ]);
    await tx.query(
      "INSERT INTO pulled_questions(building_id,fingerprint,source_quiz,question_id,reason,replacement) VALUES ($1,$2,$3,$4,$5,$6)",
      [buildingId, fingerprint(question), quizId, questionId, reason, next.id],
    );
    await tx.query("UPDATE current_quizzes SET quiz_id=$1 WHERE building_id=$2", [next.id, buildingId]);
    return { id: next.id };
  });
  return store.quiz(result.id);
}

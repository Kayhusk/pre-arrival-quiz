import { randomUUID } from "node:crypto";
import { AppError, config } from "./config.ts";
import { normalizeAnswer, scoreQuiz } from "./scoring.ts";
import { isStayAnswer, stayQuestions } from "./stay.ts";
import type { Stay } from "./stay.ts";
import type { Answers, Attempt } from "./model.ts";
import type { Reply } from "./triage.ts";
import type { Store } from "./store.ts";
import { attemptColumns } from "./store-queries.ts";

export async function latest(this: Store, arrivalId: string): Promise<Attempt | null> {
  const result = await this.db.query<Attempt>(
    `SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`,
    [arrivalId],
  );
  return result.rows[0] ?? null;
}
export async function attempt(this: Store, token: string, id: string): Promise<Attempt> {
  const arrival = await this.arrival(token);
  const result = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE id=$1 AND arrival_id=$2`, [
    id,
    arrival.id,
  ]);
  if (!result.rows[0]) throw new AppError(404, "attempt_not_found", "That attempt does not belong to this link.");
  return result.rows[0];
}
export async function start(this: Store, token: string, retake = false): Promise<Attempt> {
  if (retake)
    throw new AppError(409, "one_attempt_only", "This link has one locked try. You can still read the answers.");
  const arrival = await this.arrival(token);
  const quiz = await this.currentQuiz(arrival.buildingId);
  const source = await this.rules(arrival.buildingId);
  const id = await this.db.transaction(async (tx) => {
    await tx.query("SELECT id FROM arrivals WHERE id=$1 FOR UPDATE", [arrival.id]);
    const latest = (
      await tx.query<Attempt>(
        `SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`,
        [arrival.id],
      )
    ).rows[0];
    if (latest) return latest.id;
    if (source.hash !== quiz.rulesHash)
      throw new AppError(
        503,
        "rules_changed",
        "These questions are paused while the house rules are checked. You can still read the house rules.",
      );
    const attemptId = randomUUID();
    await tx.query("INSERT INTO attempts(id,arrival_id,quiz_id,number,started_at) VALUES ($1,$2,$3,$4,$5)", [
      attemptId,
      arrival.id,
      quiz.id,
      1,
      this.now().toISOString(),
    ]);
    return attemptId;
  });
  return this.attempt(token, id);
}
export async function save(
  this: Store,
  token: string,
  id: string,
  revision: number,
  input: Record<string, unknown>,
): Promise<Attempt> {
  const attempt = await this.attempt(token, id);
  const quiz = await this.quiz(attempt.quizId);
  if (attempt.submittedAt) throw new AppError(409, "attempt_locked", "These answers have already been sent.");
  const next: Answers = { ...attempt.answers };
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new AppError(400, "invalid_answers", "Use answers keyed by question ID.");
  for (const [questionId, value] of Object.entries(input)) {
    const question = quiz.questions.find((q) => q.id === questionId);
    if (!question) throw new AppError(400, "invalid_question", "That question does not belong to this quiz.");
    next[questionId] = normalizeAnswer(question, value);
  }
  const result = await this.db.query(
    "UPDATE attempts SET answers=$1,revision=revision+1 WHERE id=$2 AND revision=$3 AND submitted_at IS NULL RETURNING id",
    [JSON.stringify(next), id, revision],
  );
  if (!result.rows.length)
    throw new AppError(409, "stale_revision", "This page is older than your saved answers. Reload before continuing.");
  return this.attempt(token, id);
}
export async function submit(
  this: Store,
  token: string,
  id: string,
  revision: number,
  confirmUnanswered = false,
): Promise<Attempt> {
  const attempt = await this.attempt(token, id);
  const quiz = await this.quiz(attempt.quizId);
  if (attempt.submittedAt) return attempt; // An identical or repeated send returns the stored result.
  if (attempt.revision !== revision)
    throw new AppError(409, "stale_revision", "This page is older than your saved answers. Reload before sending.");
  const answers: Answers = {};
  for (const q of quiz.questions)
    answers[q.id] = attempt.answers[q.id] ?? { optionIds: [], unsure: false, leftOpen: true };
  if (!confirmUnanswered && Object.values(answers).some((a) => a.leftOpen))
    throw new AppError(409, "unanswered", "Some questions are still open. You can go back or send them like this.");
  const result = scoreQuiz(quiz, answers);
  const stored = await this.db.query(
    "UPDATE attempts SET answers=$1,result=$2,submitted_at=$5,revision=revision+1 WHERE id=$3 AND revision=$4 AND submitted_at IS NULL RETURNING id",
    [JSON.stringify(answers), JSON.stringify(result), id, revision, this.now().toISOString()],
  );
  const now = await this.attempt(token, id);
  if (!stored.rows.length && !now.submittedAt)
    throw new AppError(409, "stale_revision", "Answers changed before sending. Reload before sending.");
  return now;
}

/** What the guest says about the trip. Fixed together with the answers; a topic that isn't sent again counts as not answered. */
export async function saveStay(
  this: Store,
  token: string,
  id: string,
  revision: number,
  input: unknown,
): Promise<Attempt> {
  const attempt = await this.attempt(token, id),
    quiz = await this.quiz(attempt.quizId);
  if (attempt.submittedAt) throw new AppError(409, "attempt_locked", "These answers have already been sent.");
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new AppError(400, "invalid_stay", "Use an answer for each topic.");
  const topics = stayQuestions(config.topics, quiz.rulesText),
    stay: Stay = {};
  for (const [id, answer] of Object.entries(input)) {
    const topic = topics.find((t) => t.id === id);
    if (!topic || !isStayAnswer(answer, topic))
      throw new AppError(400, "invalid_stay", "Use the topics and answers of this step.");
    stay[id] = { ask: topic.stay!.ask, says: answer === "more" ? topic.stay!.more!.says : topic.stay!.says, answer };
  }
  const saved = await this.db.query(
    "UPDATE attempts SET stay=$1,revision=revision+1 WHERE id=$2 AND revision=$3 AND submitted_at IS NULL RETURNING id",
    [JSON.stringify(stay), id, revision],
  );
  const now = await this.attempt(token, id);
  // The same answers sent twice are no conflict.
  if (
    !saved.rows.length &&
    (now.submittedAt ||
      JSON.stringify(
        Object.entries(now.stay ?? {})
          .map(([id, said]) => [id, said.answer])
          .sort(),
      ) !==
        JSON.stringify(
          Object.entries(stay)
            .map(([id, said]) => [id, said.answer])
            .sort(),
        ))
  )
    throw new AppError(409, "stale_revision", "This page is older than your saved answers. Reload before continuing.");
  return now;
}

export async function replies(this: Store, attemptId: string): Promise<Record<string, Reply>> {
  const rows = (
    await this.db.query<{ topic: string; reply: Reply }>("SELECT topic,reply FROM guest_replies WHERE attempt_id=$1", [
      attemptId,
    ])
  ).rows;
  return Object.fromEntries(rows.map((row) => [row.topic, row.reply]));
}

/** A single answer for the visible topics. A stale form must never replace or withdraw help. */
export async function confirmStay(store: Store, token: string, id: string, topics: string[], said: unknown) {
  const attempt = await store.attempt(token, id);
  if (!attempt.submittedAt) throw new AppError(409, "not_sent", "Send your answers first.");
  const offered = Object.entries(attempt.stay ?? {})
    .filter(([, value]) => value.answer !== "no")
    .map(([topic]) => topic);
  if ((said !== "works" && said !== null) || !topics.length || !topics.every((topic) => offered.includes(topic)))
    throw new AppError(400, "invalid_reply", "Choose a topic of this stay.");
  if (said === "works")
    await store.db.query(
      "INSERT INTO guest_replies(attempt_id,topic,reply) SELECT $1,topic,'works' FROM unnest($2::text[]) AS topic ON CONFLICT (attempt_id,topic) DO NOTHING",
      [id, topics],
    );
  else
    await store.db.query("DELETE FROM guest_replies WHERE attempt_id=$1 AND topic=ANY($2::text[]) AND reply='works'", [
      id,
      topics,
    ]);
  return store.replies(id);
}

/** A reply to one topic, or null to take it back. Asking for help reopens a line the desk had closed. */
export async function reply(
  this: Store,
  token: string,
  id: string,
  topic: unknown,
  said: unknown,
): Promise<Record<string, Reply>> {
  const attempt = await this.attempt(token, id);
  if (!attempt.submittedAt) throw new AppError(409, "not_sent", "Send your answers first.");
  const offered =
    topic === "" ||
    (typeof topic === "string" &&
      !!attempt.stay &&
      Object.hasOwn(attempt.stay, topic) &&
      attempt.stay[topic].answer !== "no");
  if (!offered || !(said === null || said === "help" || (said === "works" && topic !== "")))
    throw new AppError(400, "invalid_reply", "Use a topic of this stay, and works, help or null.");
  await this.db.transaction(async (tx) => {
    // The same lock as for the desk's own marks: a request for help can't slip in unseen under "Arranged".
    await tx.query("SELECT id FROM arrivals WHERE id=$1 FOR UPDATE", [attempt.arrivalId]);
    const before =
      (
        await tx.query<{ reply: Reply }>("SELECT reply FROM guest_replies WHERE attempt_id=$1 AND topic=$2", [
          id,
          topic,
        ])
      ).rows[0]?.reply ?? null;
    if (before === said) return;
    if (said)
      await tx.query(
        "INSERT INTO guest_replies(attempt_id,topic,reply) VALUES ($1,$2,$3) ON CONFLICT (attempt_id,topic) DO UPDATE SET reply=EXCLUDED.reply,said_at=CURRENT_TIMESTAMP",
        [id, topic, said],
      );
    else await tx.query("DELETE FROM guest_replies WHERE attempt_id=$1 AND topic=$2", [id, topic]);
    if (said !== "help" && before !== "help") return;
    await tx.query("INSERT INTO desk_actions(arrival_id,context) VALUES ($1,$2) ON CONFLICT DO NOTHING", [
      attempt.arrivalId,
      id,
    ]);
    await tx.query(
      `UPDATE desk_actions SET revision=revision+1,last_action=''${said === "help" ? ",outcome='reopened',settled_at=NULL,settled_by=''" : ",outcome=CASE WHEN outcome='reopened' AND NOT EXISTS (SELECT 1 FROM guest_replies WHERE attempt_id=$2 AND reply='help') THEN '' ELSE outcome END"} WHERE arrival_id=$1 AND context=$2`,
      [attempt.arrivalId, id],
    );
  });
  return this.replies(id);
}

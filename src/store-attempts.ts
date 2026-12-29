import {randomUUID} from 'node:crypto';
import {AppError} from './config.ts';
import {normalizeAnswer, scoreQuiz} from './scoring.ts';
import type {Answers, Attempt} from './model.ts';
import type {Store} from './store.ts';
import {attemptColumns} from './store-queries.ts';

export async function latest(this: Store, arrivalId: string): Promise<Attempt | null> {
    const result = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`, [arrivalId]);
    return result.rows[0] ?? null;
  }
export async function attempt(this: Store, token: string, id: string): Promise<Attempt> {
    const arrival = await this.arrival(token);
    const result = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE id=$1 AND arrival_id=$2`, [id, arrival.id]);
    if (!result.rows[0]) throw new AppError(404, 'attempt_not_found', 'That attempt does not belong to this link.');
    return result.rows[0];
  }
export async function start(this: Store, token: string, retake = false): Promise<Attempt> {
    if (retake) throw new AppError(409, 'one_attempt_only', 'This link has one locked try. You can still read the answers.');
    const arrival = await this.arrival(token);
    const quiz = await this.currentQuiz(arrival.buildingId);
    const source = await this.rules(arrival.buildingId);
    const id = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM arrivals WHERE id=$1 FOR UPDATE', [arrival.id]);
      const latest = (await tx.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`, [arrival.id])).rows[0];
      if (latest && (!retake || !latest.submittedAt)) return latest.id;
      if(source.hash!==quiz.rulesHash) throw new AppError(503,'rules_changed','These questions are paused while the house rules are checked. You can still read the house rules.');
      const attemptId = randomUUID();
      await tx.query('INSERT INTO attempts(id,arrival_id,quiz_id,number) VALUES ($1,$2,$3,$4)', [attemptId, arrival.id, quiz.id, (latest?.number ?? 0) + 1]);
      return attemptId;
    });
    return this.attempt(token, id);
  }
export async function save(this: Store, token: string, id: string, revision: number, input: Record<string, unknown>): Promise<Attempt> {
    const attempt = await this.attempt(token, id);
    const quiz = await this.quiz(attempt.quizId);
    if (attempt.submittedAt) throw new AppError(409, 'attempt_locked', 'These answers have already been sent.');
    const next: Answers = { ...attempt.answers };
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError(400, 'invalid_answers', 'Use answers keyed by question ID.');
    for (const [questionId, value] of Object.entries(input)) {
      const question = quiz.questions.find(q => q.id === questionId);
      if (!question) throw new AppError(400, 'invalid_question', 'That question does not belong to this quiz.');
      next[questionId] = normalizeAnswer(question, value);
    }
    const result = await this.db.query('UPDATE attempts SET answers=$1,revision=revision+1 WHERE id=$2 AND revision=$3 AND submitted_at IS NULL RETURNING id', [JSON.stringify(next), id, revision]);
    if (!result.rows.length) throw new AppError(409, 'stale_revision', 'This page is older than your saved answers. Reload before continuing.');
    return this.attempt(token, id);
  }
export async function submit(this: Store, token: string, id: string, revision: number, confirmUnanswered = false): Promise<Attempt> {
    const attempt = await this.attempt(token, id);
    const quiz = await this.quiz(attempt.quizId);
    if (attempt.submittedAt) return attempt; // An identical or repeated send returns the stored result.
    if (attempt.revision !== revision) throw new AppError(409, 'stale_revision', 'This page is older than your saved answers. Reload before sending.');
    const answers: Answers = {};
    for (const q of quiz.questions) answers[q.id] = attempt.answers[q.id] ?? { optionIds: [], unsure: false, leftOpen: true };
    if (!confirmUnanswered && Object.values(answers).some(a => a.leftOpen)) throw new AppError(409, 'unanswered', 'Some questions are still open. You can go back or send them like this.');
    const result = scoreQuiz(quiz, answers);
    const stored = await this.db.query('UPDATE attempts SET answers=$1,result=$2,submitted_at=CURRENT_TIMESTAMP,revision=revision+1 WHERE id=$3 AND revision=$4 AND submitted_at IS NULL RETURNING id', [JSON.stringify(answers), JSON.stringify(result), id, revision]);
    const now = await this.attempt(token, id);
    if (!stored.rows.length && !now.submittedAt) throw new AppError(409, 'stale_revision', 'Answers changed before sending. Reload before sending.');
    return now;
  }

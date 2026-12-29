import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { AppError, config, getBuilding } from './config.ts';
import { recordedProvider, validateQuiz } from './quizzes.ts';
import type { QuizProvider } from './quizzes.ts';
import { normalizeAnswer, scoreQuiz } from './scoring.ts';
import type { ActionState, Answers, Arrival, Attempt, DeskRow, Issue, Quiz } from './model.ts';

const schema = `
CREATE TABLE IF NOT EXISTS quiz_versions (
  id text PRIMARY KEY, building_id text NOT NULL, rules_hash text NOT NULL,
  definition jsonb NOT NULL, retired_question_ids jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS current_quizzes (building_id text PRIMARY KEY, quiz_id text NOT NULL REFERENCES quiz_versions(id));
CREATE TABLE IF NOT EXISTS arrivals (
  id text PRIMARY KEY, building_id text NOT NULL, guest_name text NOT NULL,
  arrival_date text NOT NULL, token text NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS arrivals_building_date ON arrivals(building_id, arrival_date);
CREATE TABLE IF NOT EXISTS attempts (
  id text PRIMARY KEY, arrival_id text NOT NULL REFERENCES arrivals(id), quiz_id text NOT NULL REFERENCES quiz_versions(id),
  number integer NOT NULL CHECK (number > 0), revision integer NOT NULL DEFAULT 0,
  answers jsonb NOT NULL DEFAULT '{}', result jsonb,
  started_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, submitted_at timestamptz,
  UNIQUE(arrival_id, number), CHECK ((result IS NULL) = (submitted_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS attempts_one_draft ON attempts(arrival_id) WHERE submitted_at IS NULL;
CREATE TABLE IF NOT EXISTS desk_actions (
  arrival_id text NOT NULL REFERENCES arrivals(id), context text NOT NULL,
  message_sent_at timestamptz, settled_at timestamptz,
  sent_by text NOT NULL DEFAULT '', settled_by text NOT NULL DEFAULT '',
  PRIMARY KEY (arrival_id, context)
);
`;
const attemptColumns = `id, arrival_id AS "arrivalId", quiz_id AS "quizId", number, revision, answers, result,
  started_at::text AS "startedAt", submitted_at::text AS "submittedAt"`;
const arrivalColumns = `id, building_id AS "buildingId", guest_name AS "guestName", arrival_date AS "arrivalDate", token`;

export class Store {
  db: PGlite;
  constructor(dataDir = 'memory://') { this.db = new PGlite(dataDir); }
  async init(provider: QuizProvider = recordedProvider) {
    await this.db.exec(schema);
    for (const quiz of await provider.loadCheckedQuizzes()) {
      validateQuiz(quiz);
      await this.db.transaction(async tx => {
        await tx.query('INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [quiz.id, quiz.buildingId, quiz.rulesHash, JSON.stringify(quiz)]);
        await tx.query('INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [quiz.buildingId, quiz.id]);
      });
    }
  }
  async close() { await this.db.close(); }
  async quiz(id: string): Promise<Quiz> {
    const result = await this.db.query<{ definition: Quiz }>('SELECT definition FROM quiz_versions WHERE id=$1', [id]);
    if (!result.rows[0]) throw new AppError(404, 'quiz_not_found', 'That quiz is not available.');
    return result.rows[0].definition;
  }
  async currentQuiz(buildingId: string): Promise<Quiz> {
    getBuilding(buildingId);
    const result = await this.db.query<{ quiz_id: string }>('SELECT quiz_id FROM current_quizzes WHERE building_id=$1', [buildingId]);
    if (!result.rows[0]) throw new AppError(503, 'quiz_unavailable', 'The questions are not ready yet.');
    return this.quiz(result.rows[0].quiz_id);
  }
  async arrival(token: string): Promise<Arrival> {
    const result = await this.db.query<Arrival>(`SELECT ${arrivalColumns} FROM arrivals WHERE token=$1`, [token]);
    if (!result.rows[0]) throw new AppError(404, 'link_not_found', 'This link does not open a quiz.');
    return result.rows[0];
  }
  async createArrival(input: { buildingId: string; guestName: string; arrivalDate: string }): Promise<Arrival> {
    getBuilding(input.buildingId);
    if (typeof input.guestName !== 'string' || !input.guestName.trim() || input.guestName.length > config.guestNameLimit) throw new AppError(400, 'invalid_name', 'Use a short made-up guest name.');
    if (typeof input.arrivalDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.arrivalDate) || !Number.isFinite(Date.parse(input.arrivalDate)) || new Date(input.arrivalDate).toISOString().slice(0, 10) !== input.arrivalDate) throw new AppError(400, 'invalid_date', 'Use a valid arrival date.');
    const row: Arrival = { ...input, guestName: input.guestName.trim(), id: randomUUID(), token: randomUUID() };
    await this.db.query('INSERT INTO arrivals(id,building_id,guest_name,arrival_date,token) VALUES ($1,$2,$3,$4,$5)', [row.id, row.buildingId, row.guestName, row.arrivalDate, row.token]);
    return row;
  }
  async latest(arrivalId: string): Promise<Attempt | null> {
    const result = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`, [arrivalId]);
    return result.rows[0] ?? null;
  }
  async attempt(token: string, id: string): Promise<Attempt> {
    const arrival = await this.arrival(token);
    const result = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE id=$1 AND arrival_id=$2`, [id, arrival.id]);
    if (!result.rows[0]) throw new AppError(404, 'attempt_not_found', 'That attempt does not belong to this link.');
    return result.rows[0];
  }
  async start(token: string, retake = false): Promise<Attempt> {
    const arrival = await this.arrival(token);
    const quiz = await this.currentQuiz(arrival.buildingId);
    const id = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM arrivals WHERE id=$1 FOR UPDATE', [arrival.id]);
      const latest = (await tx.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`, [arrival.id])).rows[0];
      if (latest && (!retake || !latest.submittedAt)) return latest.id;
      const attemptId = randomUUID();
      await tx.query('INSERT INTO attempts(id,arrival_id,quiz_id,number) VALUES ($1,$2,$3,$4)', [attemptId, arrival.id, quiz.id, (latest?.number ?? 0) + 1]);
      return attemptId;
    });
    return this.attempt(token, id);
  }
  async save(token: string, id: string, revision: number, input: Record<string, unknown>): Promise<Attempt> {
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
  async submit(token: string, id: string, revision: number, confirmUnanswered = false): Promise<Attempt> {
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
  async desk(buildingId: string, today?: string): Promise<DeskRow[]> {
    const building = getBuilding(buildingId);
    const rows = await this.db.query<Arrival>(`SELECT ${arrivalColumns} FROM arrivals WHERE building_id=$1 ORDER BY arrival_date,guest_name,id`, [buildingId]);
    const currentQuiz = await this.currentQuiz(buildingId);
    const result: DeskRow[] = [];
    for (const arrival of rows.rows) {
      const attempt = await this.latest(arrival.id);
      const quiz = attempt ? await this.quiz(attempt.quizId) : currentQuiz;
      const issues: Issue[] = (attempt?.result?.questions ?? []).filter(q => q.score < config.maxPoints).map(r => ({ question: quiz.questions.find(q => q.id === r.questionId)!, result: r }));
      const state = !attempt?.submittedAt ? 'none' : issues.some(i => i.question.beforeArrival) ? 'settle' : issues.length ? 'mention' : 'ok';
      const context = attempt?.submittedAt ? attempt.id : 'no-quiz';
      const actions = (await this.db.query<ActionState & { sentBy: string; settledBy: string }>('SELECT message_sent_at::text AS "messageSentAt",settled_at::text AS "settledAt",sent_by AS "sentBy",settled_by AS "settledBy" FROM desk_actions WHERE arrival_id=$1 AND context=$2', [arrival.id, context])).rows[0] ?? { messageSentAt: null, settledAt: null, sentBy: '', settledBy: '' };
      const previous = await this.db.query('SELECT 1 FROM desk_actions WHERE arrival_id=$1 AND context<>$2 AND settled_at IS NOT NULL LIMIT 1', [arrival.id, context]);
      const date = today ?? new Intl.DateTimeFormat('en-CA', { timeZone: building.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      let message = '';
      if (state === 'none') {
        message = arrival.arrivalDate <= date ? `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}. Before you arrive, please read the house rules: /rules/${buildingId}` : `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}. Here are ${quiz.questions.length} short questions about the house, so we can sort things out before you arrive on ${arrival.arrivalDate}: /guest/${arrival.token}`;
      } else if (issues.length) {
        const relevant = state === 'settle' ? issues.filter(i => i.question.beforeArrival) : issues;
        message = `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}. ${state === 'settle' ? `Before you arrive on ${arrival.arrivalDate}` : 'Good to know for your stay'}:\n${relevant.map(i => `${i.question.condition}: "${i.question.quotes.join(' ')}"`).join('\n')}\n${state === 'settle' ? 'Is this about you? Then reply here and we will sort it out before you come.' : ''}`.trim();
      }
      result.push({ arrival, attempt, quiz, state, issues, actions: { ...actions, initials: actions.settledBy || actions.sentBy }, reopened: previous.rows.length > 0 && issues.length > 0 && !actions.settledAt, message });
    }
    return result;
  }
  async mark(arrivalId: string, attemptId: string | null, action: string, initials: string) {
    if (!['sent', 'settled', 'undo'].includes(action)) throw new AppError(400, 'invalid_action', 'Choose Message sent or Settled.');
    if (typeof initials !== 'string' || !/^[\p{L}0-9 .-]{1,20}$/u.test(initials.trim())) throw new AppError(400, 'invalid_initials', 'Use your initials, up to 20 characters.');
    await this.db.transaction(async tx => {
      const latest = (await tx.query<{ id: string; submitted_at: string | null }>('SELECT id,submitted_at FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1', [arrivalId])).rows[0];
      const expected = latest?.submitted_at ? latest.id : null;
      if (expected !== attemptId) throw new AppError(409, 'new_attempt', 'There are new answers. Reload this line before marking it.');
      const context = expected ?? 'no-quiz';
      await tx.query('INSERT INTO desk_actions(arrival_id,context) VALUES ($1,$2) ON CONFLICT DO NOTHING', [arrivalId, context]);
      if (action === 'undo') await tx.query('UPDATE desk_actions SET message_sent_at=NULL,settled_at=NULL,sent_by=\'\',settled_by=\'\' WHERE arrival_id=$1 AND context=$2', [arrivalId, context]);
      if (action === 'sent') await tx.query('UPDATE desk_actions SET message_sent_at=CURRENT_TIMESTAMP,sent_by=$3 WHERE arrival_id=$1 AND context=$2', [arrivalId, context, initials.trim()]);
      if (action === 'settled') await tx.query('UPDATE desk_actions SET settled_at=CURRENT_TIMESTAMP,settled_by=$3 WHERE arrival_id=$1 AND context=$2', [arrivalId, context, initials.trim()]);
    });
  }
  async manager(buildingId: string) {
    getBuilding(buildingId);
    const attempts = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE number=1 AND submitted_at IS NOT NULL AND arrival_id IN (SELECT id FROM arrivals WHERE building_id=$1)`, [buildingId]);
    const byRule = new Map<string, { ruleId: string; prompt: string; quotes: string[]; shown: number; wrong: number; unsure: number; leftOpen: number; picks: Record<string, number> }>();
    for (const attempt of attempts.rows) {
      const quiz = await this.quiz(attempt.quizId);
      const seen = new Set<string>();
      for (const question of quiz.questions) {
        if (seen.has(question.ruleId)) continue;
        seen.add(question.ruleId);
        const scored = attempt.result!.questions.find(q => q.questionId === question.id)!;
        const row = byRule.get(question.ruleId) ?? { ruleId: question.ruleId, prompt: question.prompt, quotes: question.quotes, shown: 0, wrong: 0, unsure: 0, leftOpen: 0, picks: {} };
        row.shown++;
        if (scored.unsure) row.unsure++;
        else if (scored.leftOpen) row.leftOpen++;
        else if (scored.score < config.maxPoints) row.wrong++;
        for (const id of scored.wrongOptionIds) { const text = question.options.find(o => o.id === id)!.text; row.picks[text] = (row.picks[text] ?? 0) + 1; }
        byRule.set(question.ruleId, row);
      }
    }
    return { firstAttempts: attempts.rows.length, rules: [...byRule.values()].map(row => ({ ...row, mostCommonWrongPick: Object.entries(row.picks).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null, few: row.shown < config.smallSampleSize })).sort((a,b) => (b.wrong+b.unsure+b.leftOpen)/b.shown - (a.wrong+a.unsure+a.leftOpen)/a.shown) };
  }
}

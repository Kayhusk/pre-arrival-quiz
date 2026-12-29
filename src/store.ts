import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import type { Database } from './database.ts';
import { migrate } from './migrate.ts';
import { AppError, config, getBuilding } from './config.ts';
import { recordedProvider, validateQuiz } from './quizzes.ts';
import type { QuizProvider } from './quizzes.ts';
import { normalizeAnswer, scoreQuiz } from './scoring.ts';
import { ruleEvidence, needsCorrection } from './evidence.ts';
import { arrivalDay, dayInZone, addDays } from './dates.ts';
import { readRules, sourceHash } from './rules.ts';
import type { ActionState, Answers, Arrival, Attempt, DeskRow, Issue, Quiz } from './model.ts';
import type { RulesState } from './rule-source.ts';
import type { QuizGeneration } from './generation.ts';


const attemptColumns = `id, arrival_id AS "arrivalId", quiz_id AS "quizId", number, revision, answers, result,
  started_at::text AS "startedAt", submitted_at::text AS "submittedAt"`;
const arrivalColumns = `id, building_id AS "buildingId", guest_name AS "guestName", arrival_date AS "arrivalDate", token`;

export class Store {
  db: Database;
  source: typeof readRules;
  now: () => Date;
  rulesReader?: (buildingId:string)=>Promise<RulesState>;
  generation?: QuizGeneration;
  constructor(database: string | Database = 'memory://', source = readRules, now = () => new Date()) { this.db = typeof database === 'string' ? new PGlite(database) : database; this.source=source; this.now=now; }
  async init(provider: QuizProvider = recordedProvider, options = { migrations: true }) {
    if (options.migrations) await migrate(this.db);
    for (const quiz of await provider.loadCheckedQuizzes()) {
      validateQuiz(quiz);
      await this.db.transaction(async tx => {
        await tx.query('INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [quiz.id, quiz.buildingId, quiz.rulesHash, JSON.stringify(quiz)]);
        await tx.query('INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [quiz.buildingId, quiz.id]);
        await tx.query(`UPDATE current_quizzes c SET quiz_id=$1 FROM quiz_versions old WHERE c.building_id=$2 AND old.id=c.quiz_id AND old.id LIKE $3 AND (COALESCE((old.definition->>'recordedRevision')::int,1)<$4 OR $5)`, [quiz.id,quiz.buildingId,`${quiz.buildingId}-recorded-%`,quiz.recordedRevision ?? config.recordedRevision,Boolean(quiz.generation)]);
      });
    }
  }
  async close() { await this.db.close(); }
  get databaseKind() {return this.db instanceof PGlite?'pglite':'postgresql';}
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
  async rules(buildingId: string):Promise<RulesState> {
    if(this.rulesReader) return this.rulesReader(buildingId);
    try { const text=this.source(buildingId); return {text,hash:sourceHash(text),cached:false,recordedAt:null as string|null}; }
    catch {
      const quiz=await this.currentQuiz(buildingId);
      return {text:quiz.rulesText,hash:quiz.rulesHash,cached:true,recordedAt:quiz.recordedAt};
    }
  }
  async availableQuiz(buildingId: string) {
    const quiz=await this.currentQuiz(buildingId), rules=await this.rules(buildingId);
    if ((rules.cached&&!rules.allowCached) || rules.hash!==quiz.rulesHash) throw new AppError(503,'rules_changed','These questions are paused while the house rules are checked. You can still read the house rules.');
    return quiz;
  }
  async arrival(token: string): Promise<Arrival> {
    const result = await this.db.query<Arrival>(`SELECT ${arrivalColumns} FROM arrivals WHERE token=$1`, [token]);
    if (!result.rows[0]) throw new AppError(404, 'link_not_found', 'This link does not open a quiz.');
    return result.rows[0];
  }
  async createArrival(input: { buildingId: string; guestName: string; arrivalDate: string }): Promise<Arrival> {
    const building=getBuilding(input.buildingId);
    const name=typeof input.guestName==='string' ? input.guestName.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,'').trim() : '';
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(name) || name.length > config.guestNameLimit) throw new AppError(400, 'invalid_name', 'Use a short visible made-up guest name.');
    if (typeof input.arrivalDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.arrivalDate) || !Number.isFinite(Date.parse(input.arrivalDate)) || new Date(input.arrivalDate).toISOString().slice(0, 10) !== input.arrivalDate) throw new AppError(400, 'invalid_date', 'Use a valid arrival date.');
    const today=dayInZone(building.timeZone,this.now());
    if(input.arrivalDate<today || input.arrivalDate>addDays(today,config.arrivalWindowDays)) throw new AppError(400,'arrival_out_of_range',`Choose a day from today to ${arrivalDay(addDays(today,config.arrivalWindowDays),today)}.`);
    const row: Arrival = { ...input, guestName: name, id: randomUUID(), token: randomUUID() };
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
    if (retake) throw new AppError(409, 'one_attempt_only', 'This link has one locked try. You can still read the answers.');
    const arrival = await this.arrival(token);
    const quiz = await this.currentQuiz(arrival.buildingId);
    const source = await this.rules(arrival.buildingId);
    const id = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM arrivals WHERE id=$1 FOR UPDATE', [arrival.id]);
      const latest = (await tx.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1`, [arrival.id])).rows[0];
      if (latest && (!retake || !latest.submittedAt)) return latest.id;
      if((source.cached&&!source.allowCached) || source.hash!==quiz.rulesHash) throw new AppError(503,'rules_changed','These questions are paused while the house rules are checked. You can still read the house rules.');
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
    const currentRules = await this.rules(buildingId);
    const result: DeskRow[] = [];
    for (const arrival of rows.rows) {
      const attempt = await this.latest(arrival.id);
      const quiz = attempt ? await this.quiz(attempt.quizId) : currentQuiz;
      const issues: Issue[] = (attempt?.result?.questions ?? []).filter(needsCorrection).map(r => ({ question: quiz.questions.find(q => q.id === r.questionId)!, result: r }));
      issues.sort((a,b) => quiz.weights[quiz.questions.indexOf(b.question)] - quiz.weights[quiz.questions.indexOf(a.question)]);
      const settleIssues = issues.filter(i=>i.question.beforeArrival), informationIssues = issues.filter(i=>!i.question.beforeArrival);
      const state = !attempt?.submittedAt ? 'none' : issues.some(i => i.question.beforeArrival) ? 'settle' : issues.length ? 'mention' : 'ok';
      const context = attempt?.submittedAt ? attempt.id : 'no-quiz';
      const actions = (await this.db.query<ActionState & { sentBy: string; settledBy: string }>('SELECT revision,message_sent_at::text AS "messageSentAt",settled_at::text AS "settledAt",sent_by AS "sentBy",settled_by AS "settledBy" FROM desk_actions WHERE arrival_id=$1 AND context=$2', [arrival.id, context])).rows[0] ?? { messageSentAt: null, settledAt: null, sentBy: '', settledBy: '', revision:0 };
      const previous = await this.db.query('SELECT 1 FROM desk_actions WHERE arrival_id=$1 AND context<>$2 AND settled_at IS NOT NULL LIMIT 1', [arrival.id, context]);
      const date = today ?? dayInZone(building.timeZone, this.now());
      const arriving = arrivalDay(arrival.arrivalDate, date);
      let message = '';
      if (state === 'none') {
        message = arrival.arrivalDate <= date ? `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}. Before you arrive, please read the house rules: /rules/${buildingId}` : `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}. Here are ${quiz.questions.length} short questions about the house, so we can sort things out before you arrive ${arriving}: /guest/${arrival.token}`;
      } else if (issues.length) {
        const relevant = state === 'settle' ? settleIssues : issues;
        message = `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}. ${state === 'settle' ? `Before you arrive ${arriving}` : 'Good to know for your stay'}:\n\n${relevant.map(i => {
          const quotes = ruleEvidence(i.question, i.result);
          return `${i.question.condition}:\n${quotes.map(q=>`"${q}"`).join('\n')}`;
        }).join('\n\n')}\n\n${state !== 'settle' ? '' : settleIssues.every(i => i.question.everyone) ? 'Questions? Just reply here.' : 'Please reply here and we will sort it out before you come.'}`.trim();
      }
      const rulesNotice=currentRules.cached?`Rules address unavailable since ${currentRules.failedSince??'the latest check'}. Using checked rules from ${currentRules.recordedAt}.`:currentRules.hash!==quiz.rulesHash?'House rules changed. Check the current rules before using these recorded answers.':undefined;
      if(rulesNotice) message='';
      result.push({ arrival, attempt, quiz, state, issues, settleIssues, informationIssues, actions: { ...actions, initials: actions.settledBy || actions.sentBy }, reopened: previous.rows.length > 0 && issues.length > 0 && !actions.settledAt, message, rulesNotice });
    }
    return result;
  }
  async mark(arrivalId: string, attemptId: string | null, action: string, initials: string, expectedRevision: number) {
    if (!['sent', 'settled', 'undo'].includes(action)) throw new AppError(400, 'invalid_action', 'Choose Message sent or Settled.');
    if (typeof initials !== 'string' || !/^[\p{L}0-9 .-]{0,20}$/u.test(initials.trim())) throw new AppError(400, 'invalid_initials', 'Initials are optional, up to 20 characters.');
    if (attemptId!==null && typeof attemptId!=='string') throw new AppError(400,'missing_attempt','Include attemptId, or null for a guest who has not sent answers.');
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0) throw new AppError(400,'missing_action_revision','Include the desk revision shown on this row.');
    await this.db.transaction(async tx => {
      if (!(await tx.query('SELECT id FROM arrivals WHERE id=$1 FOR UPDATE',[arrivalId])).rows.length) throw new AppError(404,'arrival_not_found','That arrival is not available.');
      const latest = (await tx.query<{ id: string; submitted_at: string | null }>('SELECT id,submitted_at FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1', [arrivalId])).rows[0];
      const expected = latest?.submitted_at ? latest.id : null;
      if (expected !== attemptId) throw new AppError(409, 'new_attempt', 'There are new answers. Reload this line before marking it.');
      const context = expected ?? 'no-quiz';
      await tx.query('INSERT INTO desk_actions(arrival_id,context) VALUES ($1,$2) ON CONFLICT DO NOTHING', [arrivalId, context]);
      const current=(await tx.query<{revision:number}>('SELECT revision FROM desk_actions WHERE arrival_id=$1 AND context=$2',[arrivalId,context])).rows[0];
      if(current.revision!==expectedRevision) throw new AppError(409,'desk_changed','This desk line has changed. Reload it before changing its state.');
      if (action === 'undo') await tx.query(`UPDATE desk_actions SET message_sent_at=CASE WHEN settled_at IS NOT NULL THEN message_sent_at ELSE NULL END,sent_by=CASE WHEN settled_at IS NOT NULL THEN sent_by ELSE '' END,settled_at=NULL,settled_by='' WHERE arrival_id=$1 AND context=$2`, [arrivalId, context]);
      if (action === 'sent') await tx.query('UPDATE desk_actions SET message_sent_at=CURRENT_TIMESTAMP,sent_by=$3 WHERE arrival_id=$1 AND context=$2', [arrivalId, context, initials.trim()]);
      if (action === 'settled') await tx.query('UPDATE desk_actions SET settled_at=CURRENT_TIMESTAMP,settled_by=$3 WHERE arrival_id=$1 AND context=$2', [arrivalId, context, initials.trim()]);
      await tx.query('UPDATE desk_actions SET revision=revision+1 WHERE arrival_id=$1 AND context=$2',[arrivalId,context]);
    });
  }
  async manager(buildingId: string) {
    getBuilding(buildingId);
    const attempts = await this.db.query<Attempt>(`SELECT ${attemptColumns} FROM attempts WHERE number=1 AND submitted_at IS NOT NULL AND arrival_id IN (SELECT id FROM arrivals WHERE building_id=$1)`, [buildingId]);
    const byRule = new Map<string, { ruleId: string; prompt: string; quotes: string[]; section: string; weight: number; shown: number; wrong: number; incomplete: number; unsure: number; leftOpen: number; picks: Record<string, number> }>();
    for (const attempt of attempts.rows) {
      const quiz = await this.quiz(attempt.quizId);
      const seen = new Set<string>();
      for (const question of quiz.questions) {
        if (seen.has(question.ruleId)) continue;
        seen.add(question.ruleId);
        const scored = attempt.result!.questions.find(q => q.questionId === question.id)!;
        const row = byRule.get(question.ruleId) ?? { ruleId: question.ruleId, prompt: question.prompt, quotes: ruleEvidence(question), section: question.section, weight: quiz.weights[quiz.questions.indexOf(question)], shown: 0, wrong: 0, incomplete: 0, unsure: 0, leftOpen: 0, picks: {} };
        row.shown++;
        if (scored.unsure) row.unsure++;
        else if (scored.leftOpen) row.leftOpen++;
        else if (scored.wrongOptionIds.length) row.wrong++;
        else if (scored.missedOptionIds.length) row.incomplete++;
        for (const id of scored.wrongOptionIds) { const text = question.options.find(o => o.id === id)!.text; row.picks[text] = (row.picks[text] ?? 0) + 1; }
        byRule.set(question.ruleId, row);
      }
    }
    const counted = (await this.db.query<{count:string;first:string|null;last:string|null}>('SELECT count(*), min(arrival_date) AS first, max(arrival_date) AS last FROM arrivals WHERE building_id=$1',[buildingId])).rows[0];
    return { firstAttempts: attempts.rows.length, totalArrivals: Number(counted.count), firstDay: counted.first, lastDay: counted.last, rules: [...byRule.values()].map(row => ({ ...row, didntKnow: row.wrong+row.incomplete+row.unsure+row.leftOpen, mostCommonWrongPick: Object.entries(row.picks).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null, few: row.shown < config.smallSampleSize })).sort((a,b) => b.didntKnow-a.didntKnow || b.wrong-a.wrong || b.weight-a.weight || a.ruleId.localeCompare(b.ruleId)) };
  }
}

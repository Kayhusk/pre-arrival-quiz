import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import type { Database } from './database.ts';
import { migrate } from './migrate.ts';
import { AppError, config, getBuilding } from './config.ts';
import { recordedProvider, validateQuiz } from './quizzes.ts';
import type { QuizProvider } from './quizzes.ts';
import { normalizeAnswer, scoreQuiz } from './scoring.ts';
import { ruleEvidence, needsCorrection, onPage, inReadingOrder } from './evidence.ts';
import { arrivalDay, dayInZone, addDays } from './dates.ts';
import { readRules, sourceHash } from './rules.ts';
import type { ActionState, Answers, Arrival, Attempt, DeskRow, Issue, Quiz } from './model.ts';
import type { RulesState } from './rule-source.ts';
import type { QuizGeneration } from './generation.ts';
import { beforeAndSince } from './learning.ts';
import type { RuleCount } from './learning.ts';


const attemptColumns = `id, arrival_id AS "arrivalId", quiz_id AS "quizId", number, revision, answers, result,
  started_at::text AS "startedAt", submitted_at::text AS "submittedAt"`;
const arrivalColumns = `id, building_id AS "buildingId", guest_name AS "guestName", arrival_date AS "arrivalDate", token`;
const noActions = { messageSentAt: null, settledAt: null, sentBy: '', settledBy: '', revision: 0 };
type DeskRecord = { arrival: Arrival; attempt: Attempt | null; actions: Omit<ActionState, 'initials'>; reopened: boolean };
/** One line for each arrival: its newest attempt, what the desk has done about it, and whether an earlier state was already settled. */
const deskQuery = `SELECT
  json_build_object('id',a.id,'buildingId',a.building_id,'guestName',a.guest_name,'arrivalDate',a.arrival_date,'token',a.token) AS arrival,
  CASE WHEN t.id IS NOT NULL THEN json_build_object('id',t.id,'arrivalId',t.arrival_id,'quizId',t.quiz_id,'number',t.number,'revision',t.revision,
    'answers',t.answers,'result',t.result,'startedAt',t.started_at::text,'submittedAt',t.submitted_at::text) END AS attempt,
  CASE WHEN d.context IS NULL THEN '${JSON.stringify(noActions)}'::json ELSE json_build_object('revision',d.revision,'messageSentAt',d.message_sent_at::text,
    'settledAt',d.settled_at::text,'sentBy',d.sent_by,'settledBy',d.settled_by) END AS actions,
  EXISTS (SELECT 1 FROM desk_actions o WHERE o.arrival_id=a.id AND o.context<>c.context AND o.settled_at IS NOT NULL) AS reopened
  FROM arrivals a
  LEFT JOIN LATERAL (SELECT * FROM attempts WHERE arrival_id=a.id ORDER BY number DESC LIMIT 1) t ON true
  CROSS JOIN LATERAL (SELECT CASE WHEN t.submitted_at IS NULL THEN 'no-quiz' ELSE t.id END AS context) c
  LEFT JOIN desk_actions d ON d.arrival_id=a.id AND d.context=c.context
  WHERE a.building_id=$1 ORDER BY a.arrival_date,a.guest_name,a.id`;

export class Store {
  db: Database;
  source: typeof readRules;
  now: () => Date;
  rulesReader?: (buildingId:string)=>Promise<RulesState>;
  generation?: QuizGeneration;
  /** The rules page as last read, for the time it can't be read. */
  lastRead = new Map<string, { text: string; readAt: string; failedSince: string | null }>();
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
    const now=this.now().toISOString();
    try {
      const text=this.source(buildingId); this.lastRead.set(buildingId,{text,readAt:now,failedSince:null});
      return {text,hash:sourceHash(text),cached:false,recordedAt:null as string|null,failedSince:null as string|null};
    } catch {
      const quiz=this.lastRead.has(buildingId)?null:await this.currentQuiz(buildingId);
      const last=this.lastRead.get(buildingId)??{text:quiz!.rulesText,readAt:quiz!.recordedAt,failedSince:null};
      last.failedSince??=now; this.lastRead.set(buildingId,last);
      return {text:last.text,hash:sourceHash(last.text),cached:true,recordedAt:last.readAt,failedSince:last.failedSince};
    }
  }
  /** `known`: the rules page if the caller has just read it, so that an address that doesn't answer is waited for once. */
  async availableQuiz(buildingId: string, known?: RulesState) {
    const quiz=await this.currentQuiz(buildingId), rules=known??await this.rules(buildingId);
    if (rules.hash!==quiz.rulesHash) throw new AppError(503,'rules_changed','These questions are paused while the house rules are checked. You can still read the house rules.');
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
      if(source.hash!==quiz.rulesHash) throw new AppError(503,'rules_changed','These questions are paused while the house rules are checked. You can still read the house rules.');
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
    // A house without a checked quiz still has guests.
    const currentQuiz = await this.currentQuiz(buildingId).catch(error => { if (error instanceof AppError && error.code === 'quiz_unavailable') return null; throw error; });
    const currentRules = await this.rules(buildingId), stands = onPage(currentRules.text);
    const quizPaused = currentQuiz?.rulesHash !== currentRules.hash;
    const rows = (await this.db.query<DeskRecord>(deskQuery, [buildingId])).rows;
    // Many guests, few quizzes: each version is fetched once.
    const quizzes = new Map(currentQuiz ? [[currentQuiz.id, currentQuiz]] : []);
    const others = [...new Set(rows.flatMap(r => r.attempt && !quizzes.has(r.attempt.quizId) ? [r.attempt.quizId] : []))];
    if (others.length) for (const { definition } of (await this.db.query<{ definition: Quiz }>('SELECT definition FROM quiz_versions WHERE id=ANY($1::text[])', [others])).rows) quizzes.set(definition.id, definition);
    const result: DeskRow[] = [];
    for (const { arrival, attempt, actions, reopened } of rows) {
      const quiz = attempt ? quizzes.get(attempt.quizId)! : currentQuiz;
      const issues: Issue[] = (attempt?.result?.questions ?? []).map(result => {
        const question = quiz!.questions.find(q => q.id === result.questionId)!;
        return { question, result, gone: ruleEvidence(question, result).filter(q => !stands(q)), knew: !needsCorrection(result) };
      }).filter(i => !i.knew || i.gone.length);
      const order = quiz ? inReadingOrder(quiz, issues.map(i => i.question)) : [];
      issues.sort((a,b) => order.indexOf(a.question) - order.indexOf(b.question));
      const settleIssues = issues.filter(i=>i.question.beforeArrival), informationIssues = issues.filter(i=>!i.question.beforeArrival);
      const state = !attempt?.submittedAt ? 'none' : issues.some(i => i.question.beforeArrival) ? 'settle' : issues.length ? 'mention' : 'ok';
      const date = today ?? dayInZone(building.timeZone, this.now());
      const arriving = arrivalDay(arrival.arrivalDate, date), past = arrival.arrivalDate < date, hello = `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}.`;
      let message = '';
      if (state === 'none') {
        message = past ? `${hello} Please read the house rules: /rules/${buildingId}` : arrival.arrivalDate === date || !quiz || (quizPaused && !attempt) ? `${hello} Before you arrive, please read the house rules: /rules/${buildingId}` : `${hello} Here are ${quiz.questions.length} short questions about the house, so we can sort things out before you arrive ${arriving}: /guest/${arrival.token}`;
      } else if (issues.length) {
        // Only what the page says now goes to a guest. If nothing is left, somebody writes the message.
        const relevant = (state === 'settle' ? settleIssues : issues).filter(i => !i.knew).map(i => ({ question: i.question, quotes: ruleEvidence(i.question, i.result).filter(stands) })).filter(i => i.quotes.length);
        const opening = state !== 'settle' ? 'Good to know for your stay' : past ? 'About your stay' : `Before you arrive ${arriving}`;
        const closing = state !== 'settle' ? '' : relevant.every(i => i.question.everyone) ? 'Questions? Just reply here.' : past ? 'Please reply here and we will sort it out.' : 'Please reply here and we will sort it out before you come.';
        if (relevant.length) message = `${hello} ${opening}:\n\n${relevant.map(i => `${i.question.condition}:\n${i.quotes.map(q => `"${q}"`).join('\n')}`).join('\n\n')}\n\nWe didn't ask about everything. All the house rules: /rules/${buildingId}\n\n${closing}`.trim();
      }
      const rules = { changed: !!attempt && quiz!.rulesHash !== currentRules.hash, unreadSince: currentRules.cached ? currentRules.failedSince ?? null : null, readAt: currentRules.recordedAt };
      result.push({ arrival, attempt, quiz, state, issues, settleIssues, informationIssues, actions: { ...actions, initials: actions.settledBy || actions.sentBy }, reopened: reopened && issues.length > 0 && !actions.settledAt, message, rules, quizPaused });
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
    const current = await this.rules(buildingId);
    const counted = (await this.db.query<{count:string;first:string|null;last:string|null}>('SELECT count(*), min(arrival_date) AS first, max(arrival_date) AS last FROM arrivals WHERE building_id=$1',[buildingId])).rows[0];
    const byRule = new Map<string, ReturnType<typeof managerRule>>();
    const earlier = new Map<string, { shown: number; didntKnow: number }>();
    const byQuiz = new Map<string, Map<string, RuleCount>>();
    let firstAttempts = 0, earlierAttempts = 0;
    // A cached quiz is not evidence that its rules still apply.
    if (!current.cached) {
      const attempts = await this.db.query<Pick<Attempt,'quizId'|'result'|'answers'>>(
        `SELECT quiz_id AS "quizId", result, answers FROM attempts
         WHERE number=1 AND submitted_at IS NOT NULL AND arrival_id IN (SELECT id FROM arrivals WHERE building_id=$1)
         ORDER BY submitted_at DESC, id`, [buildingId]);
      const versions = new Map<string, Quiz>();
      for (const attempt of attempts.rows) {
        const quiz = versions.get(attempt.quizId) ?? await this.quiz(attempt.quizId);
        versions.set(quiz.id, quiz);
        const active = quiz.rulesHash === current.hash;
        if (active) firstAttempts++;
        else earlierAttempts++;
        // Count a guest once per rule, even if a quiz asks about it twice.
        const outcomes = new Map<string, 'right'|'wrong'|'incomplete'|'unsure'|'leftOpen'>();
        for (const [index, question] of quiz.questions.entries()) {
          const id = question.ruleId;
          const scored = attempt.result!.questions.find(q => q.questionId === question.id)!;
          const outcome = scored.unsure ? 'unsure' : scored.leftOpen ? 'leftOpen'
            : scored.wrongOptionIds.length ? 'wrong' : scored.missedOptionIds.length ? 'incomplete' : 'right';
          if (!outcomes.has(id) || outcomes.get(id) === 'right' || outcome === 'wrong') outcomes.set(id, outcome);
          if (!active) continue;
          const row = byRule.get(id) ?? managerRule(question, quiz.weights[index]);
          byRule.set(id, row);
          countChoices(row, question, attempt.answers[question.id]);
        }
        for (const [id, outcome] of outcomes) {
          if (active) {
            const row = byRule.get(id)!;
            row.shown++;
            if (outcome !== 'right') row[outcome]++;
            const versionsOf = byQuiz.get(id) ?? new Map<string, RuleCount>(), again = quiz.generation?.learned?.find(l => l.asked && l.ruleId === id);
            const count = versionsOf.get(quiz.id) ?? { madeAt: quiz.recordedAt, shown: 0, didntKnow: 0, picks: Object.create(null) as Record<string, number>, ...(again && { again: { shown: again.shown, didntKnow: again.didntKnow } }) };
            count.shown++;
            if (outcome !== 'right') count.didntKnow++;
            for (const question of quiz.questions.filter(q => q.ruleId === id)) for (const wrong of attempt.result!.questions.find(q => q.questionId === question.id)!.wrongOptionIds) {
              const text = question.options.find(o => o.id === wrong)!.text;
              count.picks[text] = (count.picks[text] ?? 0) + 1;
            }
            byQuiz.set(id, versionsOf.set(quiz.id, count));
          } else {
            const before = earlier.get(id) ?? { shown: 0, didntKnow: 0 };
            before.shown++;
            if (outcome !== 'right') before.didntKnow++;
            earlier.set(id, before);
          }
        }
      }
    }
    const rules = [...byRule.values()].map(({variants, ...row}) => {
      const questions = [...variants.values()].sort((a,b) => b.shown-a.shown);
      const mostCommonWrongPick = Object.entries(row.picks).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
      const matches = (o: ManagerQuestion['options'][number]) => !o.correct && o.picked > 0 && o.text === mostCommonWrongPick;
      const example = questions.find(q => q.options.some(matches)) ?? questions[0];
      return { ...row, prompt: example.prompt, quotes: example.quotes, questions, mostCommonWrongPick,
        mostCommonWrongQuote: example.options.find(matches)?.quote ?? null,
        before: earlier.get(row.ruleId) ?? null, again: beforeAndSince([...byQuiz.get(row.ruleId)!.values()]), few: row.shown < config.smallSampleSize,
        didntKnow: row.wrong + row.incomplete + row.unsure + row.leftOpen };
    }).sort((a,b) => b.didntKnow-a.didntKnow || b.wrong-a.wrong || b.weight-a.weight || a.ruleId.localeCompare(b.ruleId));
    return { rulesAvailable: !current.cached, rulesHash: current.hash, firstAttempts, earlierAttempts, totalArrivals: Number(counted.count),
      firstDay: counted.first, lastDay: counted.last, rules };
  }
}

type ManagerQuestion = {
  prompt: string; shown: number; unsure: number; leftOpen: number; quotes: string[];
  options: { text: string; correct: boolean; quote: string; picked: number }[];
};

function managerRule(question: Quiz['questions'][number], weight: number) {
  return {
    ruleId: question.ruleId, section: question.section, weight,
    shown: 0, wrong: 0, incomplete: 0, unsure: 0, leftOpen: 0,
    picks: Object.create(null) as Record<string, number>, variants: new Map<string, ManagerQuestion>()
  };
}

function countChoices(row: ReturnType<typeof managerRule>, question: Quiz['questions'][number], answer: Answers[string]) {
  // Local IDs can change between quizzes. Match the prompt, ordered choices and answer key.
  const options = question.options.map(o => ({
    text: o.text, correct: question.correctOptionIds.includes(o.id), quote: o.quote, picked: 0
  }));
  const key = JSON.stringify([question.prompt, options.map(o => [o.text, o.correct])]);
  const variant = row.variants.get(key) ?? {
    prompt: question.prompt, quotes: ruleEvidence(question), options, shown: 0, unsure: 0, leftOpen: 0
  };
  row.variants.set(key, variant);
  variant.shown++;
  if (answer.unsure) variant.unsure++;
  else if (answer.leftOpen) variant.leftOpen++;
  else for (const [index, option] of question.options.entries()) {
    if (!answer.optionIds.includes(option.id)) continue;
    variant.options[index].picked++;
    if (!variant.options[index].correct) row.picks[option.text] = (row.picks[option.text] ?? 0) + 1;
  }
}

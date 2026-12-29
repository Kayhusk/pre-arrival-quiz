import {deskMessage} from './message.ts';
import {AppError, getBuilding} from './config.ts';
import {ruleEvidence, needsCorrection, onPage, inReadingOrder} from './evidence.ts';
import {dayInZone} from './dates.ts';
import type {DeskRow, Issue, Quiz} from './model.ts';
import type {Store} from './store.ts';
import {deskQuery, type DeskRecord} from './store-queries.ts';

export async function desk(this: Store, buildingId: string, today?: string): Promise<DeskRow[]> {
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
      const message=deskMessage({arrival,attempt,quiz,state,issues,settleIssues,quizPaused,date,stands});
      const rules = { changed: !!attempt && quiz!.rulesHash !== currentRules.hash, unreadSince: currentRules.cached ? currentRules.failedSince ?? null : null, readAt: currentRules.recordedAt };
      result.push({ arrival, attempt, quiz, state, issues, settleIssues, informationIssues, actions: { ...actions, initials: actions.settledBy || actions.sentBy }, reopened: reopened && issues.length > 0 && !actions.settledAt, message, rules, quizPaused });
    }
    return result;
  }
export async function mark(this: Store, arrivalId: string, attemptId: string | null, action: string, initials: string, expectedRevision: number) {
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

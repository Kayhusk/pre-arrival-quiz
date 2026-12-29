import type {IncomingMessage, ServerResponse} from 'node:http';
import {AppError} from './config.ts';
import {guestQuiz} from './quizzes.ts';
import {Store} from './store.ts';
import {normalizeAnswer} from './scoring.ts';
import {isOpen} from './model.ts';
import type {Attempt, Quiz} from './model.ts';
import * as views from './views.ts';

import {json, html, redirect, revision, formBody, objectBody} from './http-common.ts';
/** Where "Go on" leads: the first question not seen yet, then the first one left open, then the page before sending. */
function goOn(quiz: Quiz, attempt: Attempt): string {
  const unseen = quiz.questions.findIndex(q => !attempt.answers[q.id]);
  if (unseen >= 0) return `?q=${unseen}`;
  const open = quiz.questions.findIndex(q => isOpen(attempt, q.id));
  return open >= 0 ? `?q=${open}&open=1` : '/check';
}

/** There is no quiz to start at the moment. That is no fault of the guest's, so it gets a page of its own. */
const notNow = (error: unknown) => error instanceof AppError && ['rules_changed', 'quiz_unavailable'].includes(error.code);


export async function guestRoutes(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      match = /^\/guest\/([^/]+)(\/start)?$/.exec(path);
      if (match) {
        const arrival = await store.arrival(match[1]);
        if (method === 'POST' && match[2]) {
          const data = await formBody(req); let attempt;
          try { attempt = await store.start(arrival.token, data.get('retake') === '1'); }
          catch (error) { if (notNow(error)) { redirect(res, `/guest/${arrival.token}`); return true; } throw error; }
          const quiz=await store.quiz(attempt.quizId);
          redirect(res, `/guest/${arrival.token}/attempts/${attempt.id}${attempt.submittedAt ? '' : goOn(quiz, attempt)}`); return true;
        }
        if (method === 'GET' && !match[2]) {
          const attempt = await store.latest(arrival.id);
          if (attempt?.submittedAt) { redirect(res, `/guest/${arrival.token}/attempts/${attempt.id}`); return true; }
          try {
            const rules = await store.rules(arrival.buildingId);
            html(res, views.start(arrival, attempt ? await store.quiz(attempt.quizId) : await store.availableQuiz(arrival.buildingId, rules), attempt, store.now(), rules.text));
          }
          catch (error) { if (notNow(error)) html(res, views.waitingPage(arrival, (error as AppError).code, store.now())); else throw error; }
          return true;
        }
      }
      match = /^\/guest\/([^/]+)\/attempts\/([^/]+)(\/(answer|submit|check))?$/.exec(path);
      if (match) {
        const token = match[1], id = match[2]; const arrival = await store.arrival(token);
        let attempt = await store.attempt(token, id); const quiz = await store.quiz(attempt.quizId);
        const base = `/guest/${token}/attempts/${id}`;
        if (method === 'GET' && !match[3]) {
          if (attempt.submittedAt) { const rules=await store.rules(arrival.buildingId); html(res, views.resultPage(arrival, attempt, quiz, {rulesText:rules.text}, url.searchParams.get('note') === 'late', store.now())); }
          else if (!url.searchParams.has('q')) redirect(res, base + goOn(quiz, attempt));
          else {
            const q = Number(url.searchParams.get('q'));
            if (!Number.isSafeInteger(q) || q < 0 || q >= quiz.questions.length) throw new AppError(400, 'invalid_question', 'Choose a question in this quiz.');
            html(res, views.questionPage(arrival, attempt, quiz, q, { elsewhere: url.searchParams.get('note') === 'elsewhere', onlyOpen: url.searchParams.get('open') === '1' }));
          }
          return true;
        }
        // Every sent form is answered with a redirect, so the browser's Back never meets a sent form.
        if (method === 'GET' && match[4] === 'check') {
          if (attempt.submittedAt) redirect(res, base); else html(res, views.checkPage(arrival, attempt, quiz, url.searchParams.get('note') === 'elsewhere'));
          return true;
        }
        if (method === 'POST' && (match[4] === 'answer' || match[4] === 'submit')) {
          const data = await formBody(req);
          if (attempt.submittedAt) { redirect(res, `${base}?note=late`); return true; }
          let go = 'send', index = 0;
          if (match[4] === 'answer') {
            index = Number(data.get('index')); const questionId = data.get('questionId') ?? '';
            if (!Number.isInteger(index) || quiz.questions[index]?.id !== questionId) throw new AppError(400, 'invalid_question', 'That question is not in this quiz.');
            const incoming={optionIds:data.getAll('optionIds'),unsure:data.get('notSure')==='1'};
            try { attempt = await store.save(token, id, revision(data.get('revision')), { [questionId]: incoming }); }
            catch(error) {
              if(!(error instanceof AppError)||error.code!=='stale_revision') throw error;
              attempt=await store.attempt(token,id);
              const current=attempt.answers[questionId]??{optionIds:[],unsure:false,leftOpen:true};
              const answer=normalizeAnswer(quiz.questions[index],incoming);
              const same=answer.unsure===current.unsure && answer.leftOpen===current.leftOpen && answer.optionIds.length===current.optionIds.length && answer.optionIds.every((value,i)=>value===current.optionIds[i]);
              if(!same) {
                redirect(res, `${base}?q=${index}&note=elsewhere${data.get('open') === '1' ? '&open=1' : ''}`); return true;
              }
            }
            go = data.get('go') ?? 'next';
          }
          if (go === 'next' && data.get('open') === '1') {
            const next = quiz.questions.findIndex((q, i) => i > index && isOpen(attempt, q.id));
            redirect(res, next < 0 ? `${base}/check` : `${base}?q=${next}&open=1`); return true;
          }
          if (go !== 'send') { redirect(res, `${base}?q=${Math.max(0, Math.min(quiz.questions.length-1, index+(go === 'back' ? -1 : 1)))}`); return true; }
          try { await store.submit(token, id, match[4] === 'submit' ? revision(data.get('revision')) : attempt.revision, data.get('confirmUnanswered') === '1'); redirect(res, base); }
          catch (error) {
            if (error instanceof AppError && error.code === 'stale_revision') redirect(res, `${base}/check?note=elsewhere`);
            else if (error instanceof AppError && error.code === 'unanswered') redirect(res, `${base}/check`);
            else throw error;
          }
          return true;
        }
      }

  return false;
}


export async function guestApi(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      match = /^\/api\/guest\/([^/]+)$/.exec(path);
      if (method === 'GET' && match) {
        const arrival = await store.arrival(match[1]); const attempt = await store.latest(arrival.id);
        const quiz = attempt ? await store.quiz(attempt.quizId) : await store.availableQuiz(arrival.buildingId);
        json(res, { arrival, attempt, quiz: attempt?.submittedAt ? quiz : guestQuiz(quiz) }); return true;
      }
      match = /^\/api\/guest\/([^/]+)\/attempts$/.exec(path);
      if (method === 'POST' && match) {
        const data = await objectBody(req);
        if (data.retake !== undefined && typeof data.retake !== 'boolean') throw new AppError(400, 'invalid_retake', 'retake must be a boolean.');
        const attempt = await store.start(match[1], data.retake === true);
        json(res, { attempt, quiz: attempt.submittedAt ? await store.quiz(attempt.quizId) : guestQuiz(await store.quiz(attempt.quizId)) }, 201); return true;
      }
      match = /^\/api\/guest\/([^/]+)\/attempts\/([^/]+)(\/submit)?$/.exec(path);
      if (match && ((method === 'PATCH' && !match[3]) || (method === 'POST' && match[3]))) {
        const data = await objectBody(req);
        if (data.confirmUnanswered !== undefined && typeof data.confirmUnanswered !== 'boolean') throw new AppError(400, 'invalid_confirmation', 'confirmUnanswered must be a boolean.');
        const attempt = method === 'PATCH' ? await store.save(match[1], match[2], revision(data.revision), data.answers as Record<string, unknown>) : await store.submit(match[1], match[2], revision(data.revision), data.confirmUnanswered === true);
        json(res, { attempt }); return true;
      }

  return false;
}

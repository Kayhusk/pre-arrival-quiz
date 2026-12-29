import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { AppError, config, getBuilding } from './config.ts';
import { guestQuiz } from './quizzes.ts';
import { Store } from './store.ts';
import { normalizeAnswer } from './scoring.ts';
import { isOpen } from './model.ts';
import type { Attempt, Quiz } from './model.ts';
import * as views from './views.ts';
import * as staff from './staff.ts';
import { readRules } from './rules.ts';
import { generationPanel } from './generation-view.ts';
import {publicGenerationRun} from './generation-public.ts';

function json(res: ServerResponse, data: unknown, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }
function html(res: ServerResponse, data: string, status = 200) { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(data); }
function redirect(res: ServerResponse, path: string) { res.writeHead(303, { Location: path }); res.end(); }
function revision(value: unknown) {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '' || !Number.isSafeInteger(Number(value)) || Number(value) < 0) throw new AppError(400, 'invalid_revision', 'Include the saved answer revision.');
  return Number(value);
}
async function body(req: IncomingMessage) {
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > config.bodyLimitBytes) throw new AppError(413, 'body_too_large', 'That request is too large.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function objectBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new AppError(415, 'json_required', 'Use application/json.');
  let data: unknown;
  try { data = JSON.parse(await body(req)); } catch (error) { if (error instanceof AppError) throw error; throw new AppError(400, 'invalid_json', 'That JSON is not valid.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AppError(400, 'object_required', 'Use a JSON object.');
  return data as Record<string, unknown>;
}
export async function formBody(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) throw new AppError(415, 'form_required', 'Use the form on this page.');
  return new URLSearchParams(await body(req));
}

/** Where "Go on" leads: the first question not seen yet, then the first one left open, then the page before sending. */
function goOn(quiz: Quiz, attempt: Attempt): string {
  const unseen = quiz.questions.findIndex(q => !attempt.answers[q.id]);
  if (unseen >= 0) return `?q=${unseen}`;
  const open = quiz.questions.findIndex(q => isOpen(attempt, q.id));
  return open >= 0 ? `?q=${open}&open=1` : '/check';
}

/** There is no quiz to start at the moment. That is no fault of the guest's, so it gets a page of its own. */
const notNow = (error: unknown) => error instanceof AppError && ['rules_changed', 'quiz_unavailable'].includes(error.code);

export function handler(store: Store, origin: string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    let path = req.url ?? '/';
    const method = req.method==='HEAD'?'GET':req.method;
    try {
      if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new AppError(400,'invalid_path','Use a path in this app.');
      const url = new URL(path, origin);
      path = url.pathname;
      if (method !== 'GET' && req.headers.origin && req.headers.origin !== origin) throw new AppError(403, 'origin_rejected', 'Use this app to send your answers.');
      if(method==='GET'&&path==='/robots.txt') {res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});res.end('User-agent: *\nDisallow: /\n');return;}
      if (method === 'GET' && ['/style.css', '/staff.css', '/app.js', '/icon.svg', '/subjects.svg', '/harbor.svg', '/street.svg', '/fonts/dm-sans.woff2', '/fonts/source-serif-4-normal.woff2', '/fonts/source-serif-4-italic.woff2'].includes(path)) {
        const contents = await readFile(`public${path}`);
        res.writeHead(200, { 'Content-Type': path.endsWith('.css') ? 'text/css; charset=utf-8' : path.endsWith('.js') ? 'text/javascript; charset=utf-8' : path.endsWith('.woff2') ? 'font/woff2' : 'image/svg+xml' }); res.end(contents); return;
      }
      if (method === 'GET' && path === '/api/health') { await store.db.query('SELECT 1'); json(res, { status: 'ok', mode: store.generation?.ready()?'live':'recorded', database: store.databaseKind }); return; }
      let liveMatch=/^\/api\/buildings\/([^/]+)\/quizzes$/.exec(path);
      if(liveMatch&&store.generation) {
        const id=getBuilding(liveMatch[1]).id;
        if(method==='GET') { json(res,{ready:store.generation.ready(),run:publicGenerationRun(await store.generation.jobs.latest(id))});return; }
        if(method==='POST') { await objectBody(req);const result=await store.generation.make(id);json(res,publicGenerationRun(result),result.status==='active'?201:502);return; }
      }
      liveMatch=/^\/raw-rules\/([^/]+)$/.exec(path);
      if(method==='GET'&&liveMatch) {const text=readRules(getBuilding(liveMatch[1]).id);res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8'});res.end(text);return;}
      if (method === 'GET' && path === '/api/buildings') { json(res, { buildings: config.buildings.map(({ id,name,desk }) => ({ id,name,desk })) }); return; }
      if (method === 'POST' && path === '/api/arrivals') {
        const data = await objectBody(req);
        const arrival = await store.createArrival(data as unknown as { buildingId:string;guestName:string;arrivalDate:string });
        json(res, { ...arrival, guestUrl: `/guest/${arrival.token}` }, 201); return;
      }
      let match = /^\/api\/guest\/([^/]+)$/.exec(path);
      if (method === 'GET' && match) {
        const arrival = await store.arrival(match[1]); const attempt = await store.latest(arrival.id);
        const quiz = attempt ? await store.quiz(attempt.quizId) : await store.availableQuiz(arrival.buildingId);
        json(res, { arrival, attempt, quiz: attempt?.submittedAt ? quiz : guestQuiz(quiz) }); return;
      }
      match = /^\/api\/guest\/([^/]+)\/attempts$/.exec(path);
      if (method === 'POST' && match) {
        const data = await objectBody(req);
        if (data.retake !== undefined && typeof data.retake !== 'boolean') throw new AppError(400, 'invalid_retake', 'retake must be a boolean.');
        const attempt = await store.start(match[1], data.retake === true);
        json(res, { attempt, quiz: attempt.submittedAt ? await store.quiz(attempt.quizId) : guestQuiz(await store.quiz(attempt.quizId)) }, 201); return;
      }
      match = /^\/api\/guest\/([^/]+)\/attempts\/([^/]+)(\/submit)?$/.exec(path);
      if (match && ((method === 'PATCH' && !match[3]) || (method === 'POST' && match[3]))) {
        const data = await objectBody(req);
        if (data.confirmUnanswered !== undefined && typeof data.confirmUnanswered !== 'boolean') throw new AppError(400, 'invalid_confirmation', 'confirmUnanswered must be a boolean.');
        const attempt = method === 'PATCH' ? await store.save(match[1], match[2], revision(data.revision), data.answers as Record<string, unknown>) : await store.submit(match[1], match[2], revision(data.revision), data.confirmUnanswered === true);
        json(res, { attempt }); return;
      }
      if (method === 'GET' && path === '/api/desk') { json(res, { arrivals: await store.desk(url.searchParams.get('buildingId') ?? config.buildings[0].id) }); return; }
      if (method === 'GET' && path === '/api/manager') { json(res, await store.manager(url.searchParams.get('buildingId') ?? config.buildings[0].id)); return; }
      match = /^\/api\/desk\/([^/]+)\/actions$/.exec(path);
      if (method === 'POST' && match) { const data = await objectBody(req); await store.mark(match[1], data.attemptId as string|null, String(data.action ?? ''), String(data.initials ?? ''),revision(data.revision)); json(res, { saved: true }); return; }
      if (method === 'GET' && path === '/') { html(res, views.home()); return; }
      match = /^\/buildings\/([^/]+)$/.exec(path);
      if (method === 'GET' && match) { html(res, views.registration(match[1], store.now(), url.searchParams.get('problem') ?? '')); return; }
      match = /^\/rules\/([^/]+)$/.exec(path);
      if (method === 'GET' && match) {
        const b = getBuilding(match[1]), rules=await store.rules(b.id);
        let back=`/buildings/${b.id}`;
        const token=url.searchParams.get('guest');
        if(token) { const arrival=await store.arrival(token); if(arrival.buildingId===b.id) back=`/guest/${arrival.token}`; }
        html(res,views.rulesPage(b.id,rules.text,back,rules.cached?rules.recordedAt:null)); return;
      }
      if (method === 'POST' && path === '/arrivals') {
        const data = await formBody(req);
        const buildingId = data.get('buildingId') ?? '';
        try { redirect(res, `/guest/${(await store.createArrival({ buildingId, guestName: data.get('guestName') ?? '', arrivalDate: data.get('arrivalDate') ?? '' })).token}`); }
        catch (error) {
          const problem = error instanceof AppError && { invalid_name: 'name', invalid_date: 'date', arrival_out_of_range: 'date' }[error.code];
          if (problem) redirect(res, `/buildings/${buildingId}?problem=${problem}`); else throw error;
        }
        return;
      }
      match = /^\/guest\/([^/]+)(\/start)?$/.exec(path);
      if (match) {
        const arrival = await store.arrival(match[1]);
        if (method === 'POST' && match[2]) {
          const data = await formBody(req); let attempt;
          try { attempt = await store.start(arrival.token, data.get('retake') === '1'); }
          catch (error) { if (notNow(error)) { redirect(res, `/guest/${arrival.token}`); return; } throw error; }
          const quiz=await store.quiz(attempt.quizId);
          redirect(res, `/guest/${arrival.token}/attempts/${attempt.id}${attempt.submittedAt ? '' : goOn(quiz, attempt)}`); return;
        }
        if (method === 'GET' && !match[2]) {
          const attempt = await store.latest(arrival.id);
          if (attempt?.submittedAt) { redirect(res, `/guest/${arrival.token}/attempts/${attempt.id}`); return; }
          try {
            const rules = await store.rules(arrival.buildingId);
            html(res, views.start(arrival, attempt ? await store.quiz(attempt.quizId) : await store.availableQuiz(arrival.buildingId, rules), attempt, store.now(), rules.text));
          }
          catch (error) { if (notNow(error)) html(res, views.waitingPage(arrival, (error as AppError).code, store.now())); else throw error; }
          return;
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
          return;
        }
        // Every sent form is answered with a redirect, so the browser's Back never meets a sent form.
        if (method === 'GET' && match[4] === 'check') {
          if (attempt.submittedAt) redirect(res, base); else html(res, views.checkPage(arrival, attempt, quiz, url.searchParams.get('note') === 'elsewhere'));
          return;
        }
        if (method === 'POST' && (match[4] === 'answer' || match[4] === 'submit')) {
          const data = await formBody(req);
          if (attempt.submittedAt) { redirect(res, `${base}?note=late`); return; }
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
                redirect(res, `${base}?q=${index}&note=elsewhere${data.get('open') === '1' ? '&open=1' : ''}`); return;
              }
            }
            go = data.get('go') ?? 'next';
          }
          if (go === 'next' && data.get('open') === '1') {
            const next = quiz.questions.findIndex((q, i) => i > index && isOpen(attempt, q.id));
            redirect(res, next < 0 ? `${base}/check` : `${base}?q=${next}&open=1`); return;
          }
          if (go !== 'send') { redirect(res, `${base}?q=${Math.max(0, Math.min(quiz.questions.length-1, index+(go === 'back' ? -1 : 1)))}`); return; }
          try { await store.submit(token, id, match[4] === 'submit' ? revision(data.get('revision')) : attempt.revision, data.get('confirmUnanswered') === '1'); redirect(res, base); }
          catch (error) {
            if (error instanceof AppError && error.code === 'stale_revision') redirect(res, `${base}/check?note=elsewhere`);
            else if (error instanceof AppError && error.code === 'unanswered') redirect(res, `${base}/check`);
            else throw error;
          }
          return;
        }
      }
      if (method === 'GET' && path === '/desk') { const id = url.searchParams.get('building') ?? config.buildings[0].id; html(res, staff.deskPage(id, await store.desk(id), origin, store.now(), { guest: url.searchParams.get('guest') ?? '', did: url.searchParams.get('did') ?? '' })); return; }
      if (method === 'GET' && path === '/manager') {
        const id = url.searchParams.get('building') ?? config.buildings[0].id;
        const report=await store.manager(id),current=await store.currentQuiz(id).catch(()=>null),page=staff.managerPage(id,report,store.now(),current);
        const panel=store.generation?generationPanel(id,store.generation.ready(),current,await store.generation.jobs.latest(id),store.generation.unavailableReason(),report,url.searchParams.get('made')==='1'):'';
        html(res,page.replace('<footer class="foot">',()=>panel+'<footer class="foot">'));return;
      }
      if(method==='POST'&&path==='/manager/quizzes'&&store.generation) {
        const data=await formBody(req),id=getBuilding(data.get('buildingId')??'').id;
        const result=await store.generation.make(id);redirect(res,`/manager?building=${id}${result.status==='active'?'&made=1':''}#quiz-making`);return;
      }
      if (method === 'POST' && path === '/desk/actions') {
        const data = await formBody(req); const buildingId = data.get('buildingId') ?? ''; getBuilding(buildingId);
        const guest = encodeURIComponent(data.get('arrivalId') ?? ''); let did = data.get('state') ?? '';
        try { await store.mark(data.get('arrivalId') ?? '', data.get('attemptId') || null, did, data.get('initials') ?? '',revision(data.get('revision'))); }
        catch (error) { if (error instanceof AppError && ['desk_changed', 'new_attempt'].includes(error.code)) did = 'changed'; else throw error; }
        redirect(res, `/desk?building=${buildingId}&guest=${guest}&did=${did}#arrival-${guest}`); return;
      }
      throw new AppError(404, 'not_found', 'That page or API route is not available.');
    } catch (error) {
      const status = error instanceof AppError ? error.status : 500;
      const message = error instanceof AppError ? error.message : 'This page cannot load right now. Please try again.';
      if (!(error instanceof AppError)) console.error('request_failed', error instanceof Error ? error.name : 'unknown');
      if (path.startsWith('/api/')) json(res, { error: error instanceof AppError ? error.code : 'internal_error', message }, status);
      else {
        const attemptPath = /^\/guest\/[^/]+\/attempts\/[^/]+/.exec(path)?.[0];
        const guestPath = /^\/guest\/[^/]+/.exec(path)?.[0];
        html(res, views.errorPage(message,attemptPath ?? guestPath ?? '/'), status);
      }
    }
  };
}

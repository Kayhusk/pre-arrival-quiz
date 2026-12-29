import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Store } from '../src/store.ts';
import { handler } from '../src/http.ts';
import { recordedQuizzes } from '../src/quizzes.ts';
import { hostedHandler } from '../src/hosted.ts';
import { seedDemo } from '../src/demo.ts';

async function app(accessCode?: string) {
  const store = new Store('memory://',undefined,()=>new Date('2026-12-29T17:00:00Z')); await store.init();
  const serve=accessCode === undefined ? handler(store, 'http://127.0.0.1:0') : hostedHandler(store,'http://127.0.0.1:0',accessCode);
  const server = createServer((req,res)=>{
    // Vercel documents request.body as a lazy getter; native streams must work without accessing it.
    Object.defineProperty(req,'body',{get(){throw new Error('The optional helper was accessed.');}});
    return serve(req,res);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert(address && typeof address !== 'string');
  return { store, base: `http://127.0.0.1:${address.port}`, async close() { server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve())); await store.close(); } };
}
const json = (value: unknown, method = 'POST') => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
const form = (data: URLSearchParams) => ({ method: 'POST', redirect: 'manual' as const, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: data });

test('one demo command fills both desks and repeats without duplicate guests or changed actions', async () => {
  const instance=await app();
  try {
    const clock=new Date('2026-12-29T17:00:00Z');
    assert.deepEqual(await seedDemo(instance.base,'',clock),{created:9,skipped:0});
    const before=await instance.store.desk('pine-court');
    assert(before.some(r=>r.state==='none'));
    assert(before.some(r=>r.actions.settledAt));
    const desk=await (await fetch(instance.base+'/desk?building=pine-court')).text();
    assert(desk.includes('Noise, Pool'));
    assert.deepEqual(await seedDemo(instance.base,'',clock),{created:0,skipped:9});
    assert.deepEqual(await instance.store.desk('pine-court'),before);
  } finally { await instance.close(); }
});

test('hosted demo password protects pages, files and APIs, including writes; empty code stays closed', async () => {
  const instance = await app('test-code');
  try {
    for (const path of ['/','/style.css','/api/health','/api/manager','/api/desk','/rules/pine-court']) {
      const refused = await fetch(instance.base+path); assert.equal(refused.status,401); assert(refused.headers.has('www-authenticate'));
      const allowed = await fetch(instance.base+path,{headers:{authorization:'Basic '+Buffer.from('demo:test-code').toString('base64')}});
      assert.equal(allowed.status,200,path);
    }
    assert.equal((await fetch(instance.base+'/api/arrivals',json({buildingId:'pine-court',guestName:'Unauthenticated',arrivalDate:'2026-12-30'}))).status,401);
    assert.equal((await instance.store.manager('pine-court')).totalArrivals,0);
  } finally { await instance.close(); }
  const closed = await app('');
  try { assert.equal((await fetch(closed.base+'/')).status,401); }
  finally { await closed.close(); }
});

test('malformed paths cannot kill the server; stale forms stay linked to their own saved attempt', async () => {
  const instance=await app();
  try {
    assert.equal((await fetch(instance.base+'//')).status,400);
    assert.equal((await fetch(instance.base+'/api/health')).status,200);
    const arrival=await instance.store.createArrival({buildingId:'harbor-lofts',guestName:'Back button',arrivalDate:'2026-12-30'});
    const attempt=await instance.store.start(arrival.token), path=`/guest/${arrival.token}/attempts/${attempt.id}`;
    const data=new URLSearchParams({questionId:'gym',index:'0',revision:'0',go:'next'});
    assert.equal((await fetch(instance.base+path+'/answer',form(data))).status,303);
    const same=await fetch(instance.base+path+'/answer',form(data)); assert.equal(same.status,303);
    const changed=new URLSearchParams(data);changed.set('optionIds','c');
    const stale=await fetch(instance.base+path+'/answer',form(changed)); assert.equal(stale.status,200);
    const savedQuestion=await stale.text(); assert(savedQuestion.includes('This question was saved elsewhere. Check it and go on.')); assert(savedQuestion.includes('Question 1 of 8'));
    const saved=await instance.store.attempt(arrival.token,attempt.id);
    await instance.store.submit(arrival.token,attempt.id,saved.revision,true);
    const locked=await fetch(instance.base+path+'/answer',form(data));
    assert.equal(locked.status,409);
    const explanation=await locked.text(); assert(explanation.includes('Changes on this older page were not saved.')); assert(explanation.includes(`href="${path}"`));
    const rules=await (await fetch(instance.base+'/rules/harbor-lofts?guest='+arrival.token)).text();
    assert(rules.includes('<strong>4:00 PM</strong>')); assert(rules.includes(`href="/guest/${arrival.token}"`));
  } finally { await instance.close(); }
});

test('REST journeys for both buildings: hidden key, submission, repeated send, score and staff report', async () => {
  const instance = await app();
  try {
    for (const quiz of recordedQuizzes()) {
      const created = await fetch(instance.base+'/api/arrivals', json({ buildingId: quiz.buildingId, guestName: 'Demo <guest>', arrivalDate:'2026-12-30' }));
      assert.equal(created.status, 201); const arrival = await created.json() as { token:string;id:string };
      const before = await fetch(instance.base+`/api/guest/${arrival.token}`);
      const beforeText = await before.text(); assert(!beforeText.includes('correctOptionIds')); assert(!beforeText.includes('"quote"'));
      const started = await (await fetch(instance.base+`/api/guest/${arrival.token}/attempts`, json({}))).json() as {attempt:{id:string;revision:number}};
      const path = `/api/guest/${arrival.token}/attempts/${started.attempt.id}`;
      const answers = Object.fromEntries(quiz.questions.map(q=>[q.id,{optionIds:q.correctOptionIds,unsure:false}]));
      const saved = await (await fetch(instance.base+path, json({revision:0,answers},'PATCH'))).json() as {attempt:{revision:number}};
      const sent = await fetch(instance.base+path+'/submit', json({revision:saved.attempt.revision})); assert.equal(sent.status,200);
      const result = await sent.json() as {attempt:{result:{finalScore:number};submittedAt:string}};
      assert.equal(result.attempt.result.finalScore,4);
      const duplicate = await (await fetch(instance.base+path+'/submit', json({revision:saved.attempt.revision}))).json() as typeof result;
      assert.equal(duplicate.attempt.submittedAt,result.attempt.submittedAt);
      const page = await (await fetch(instance.base+`/guest/${arrival.token}/attempts/${started.attempt.id}`)).text();
      assert(page.includes('Demo &lt;guest&gt;')); assert(!page.includes('Demo <guest>'));
      assert(page.includes('Right, you picked it')); assert(!page.includes('Score 4'));
      const manager = await (await fetch(instance.base+`/api/manager?buildingId=${quiz.buildingId}`)).json() as {firstAttempts:number}; assert.equal(manager.firstAttempts,1);
      const staff = await (await fetch(instance.base+`/desk?building=${quiz.buildingId}`)).text(); assert(staff.includes('Knew every rule'));
    }
  } finally { await instance.close(); }
});

test('plain HTML forms work without JavaScript, preserve unsure and confirm unanswered once', async () => {
  const instance = await app();
  try {
    const arrival = await instance.store.createArrival({buildingId:'harbor-lofts',guestName:'No script',arrivalDate:'2026-12-30'});
    const response = await fetch(instance.base+`/guest/${arrival.token}/start`, form(new URLSearchParams())); assert.equal(response.status,303);
    const path = new URL(response.headers.get('location')!,instance.base).pathname;
    assert.equal(new URL(response.headers.get('location')!,instance.base).searchParams.get('q'),'0');
    let page = await (await fetch(instance.base+path)).text();
    assert(page.includes('name="notSure"')); assert(page.includes('One or more are right.'));
    const id = path.split('/').at(-1)!;
    const saved = await fetch(instance.base+path+'/answer', form(new URLSearchParams({questionId:'gym',index:'0',revision:'0',optionIds:'a',notSure:'1',go:'next'})));
    assert.equal(saved.status,303);
    const attempt = await instance.store.attempt(arrival.token,id);
    assert.equal(attempt.answers.gym.unsure,true); assert.deepEqual(attempt.answers.gym.optionIds,['a']);
    const last = await fetch(instance.base+path+'/answer', form(new URLSearchParams({questionId:'parking',index:'7',revision:'1',go:'send'})));
    assert.equal(last.status,200); page = await last.text(); assert(page.includes('questions are still open'));
    assert(page.includes('Go to the question')); assert(!page.includes('correctOptionIds'));
    const confirmed = await fetch(instance.base+path+'/submit',form(new URLSearchParams({revision:'2',confirmUnanswered:'1'})));
    assert.equal(confirmed.status,303);
    const done = await instance.store.attempt(arrival.token,id); assert(done.submittedAt); assert.equal(done.answers.parking.leftOpen,true);
    const repeated = await fetch(instance.base+path+'/submit',form(new URLSearchParams({revision:'2',confirmUnanswered:'1'}))); assert.equal(repeated.status,409);
    assert((await repeated.text()).includes(path));
    assert.equal((await instance.store.manager('harbor-lofts')).firstAttempts,1);
  } finally { await instance.close(); }
});

test('bad inputs stay clear failures and foreign origins cannot post forms', async () => {
  const instance = await app();
  try {
    const home = await fetch(instance.base+'/');
    assert.equal(home.headers.get('referrer-policy'), 'same-origin', 'plain form POSTs need an origin while capability paths stay private outside this app');
    assert.equal((await fetch(instance.base+'/api/arrivals',{...json({buildingId:'harbor-lofts',guestName:'Same origin',arrivalDate:'2026-12-30'}),headers:{'content-type':'application/json',origin:'http://127.0.0.1:0'}})).status,201);
    assert.equal((await fetch(instance.base+'/api/arrivals',json({buildingId:'harbor-lofts',guestName:'Demo',arrivalDate:'2026-99-99'}))).status,400);
    assert.equal((await fetch(instance.base+'/api/arrivals',{method:'POST',headers:{'content-type':'application/json'},body:'{'})).status,400);
    assert.equal((await fetch(instance.base+'/arrivals',{...form(new URLSearchParams()),headers:{'content-type':'application/x-www-form-urlencoded',origin:'https://another.example'}})).status,403);
    assert.equal((await fetch(instance.base+'/api/guest/unknown')).status,404);
    assert.equal((await fetch(instance.base+'/api/desk/unknown/actions',json({attemptId:null,revision:0,action:'sent'}))).status,404);
    assert.equal((await fetch(instance.base+'/style.css')).status,200);
    assert.equal((await fetch(instance.base+'/icon.svg')).status,200);
  } finally { await instance.close(); }
});

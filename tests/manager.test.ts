import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { Store } from './store-fixture.ts';
import { managerPage } from '../src/staff.ts';
import { handler } from '../src/http.ts';
import { readRules, sourceHash } from '../src/rules.ts';
import type { Quiz } from '../src/model.ts';

const building = 'pine-court';
const now = () => new Date('2026-12-29T17:00:00Z');
async function changeQuiz(store: Store, edit: (quiz: Quiz) => void) {
  const quiz = await store.currentQuiz(building);
  quiz.id += '-next';
  edit(quiz);
  await store.init({ loadCheckedQuizzes: async () => [quiz] }, { migrations: false });
  await store.db.query('UPDATE current_quizzes SET quiz_id=$1 WHERE building_id=$2', [quiz.id, building]);
}
async function guest(store: Store, changes: Record<string,string[] | 'unsure'>) {
  const {token} = await store.createArrival({buildingId: building, arrivalDate: '2026-12-30', guestName: 'Sample guest'});
  const start = await store.start(token);
  const quiz = await store.quiz(start.quizId);
  const answers = Object.fromEntries(quiz.questions.map(q => {
    const answer = changes[q.id] ?? q.correctOptionIds;
    return [q.id, {optionIds: answer === 'unsure' ? [] : answer, unsure: answer === 'unsure'}];
  }));
  const saved = await store.save(token, start.id, start.revision, answers);
  await store.submit(token, saved.id, saved.revision, true);
}

test('only current rules rank, even before a new quiz exists, and earlier misses stay beside matching rules', async () => {
  let rules = readRules(building);
  const store = new Store('memory://', () => { if (!rules) throw Error('offline'); return rules; }, now);
  await store.init();
  try {
    await guest(store, {pool: ['a']});
    await guest(store, {pool: ['a']});
    rules += '\nUpdated house rules.';
    const empty = await store.manager(building);
    assert.equal(empty.firstAttempts, 0);
    assert.deepEqual(empty.rules, []);
    assert.match(managerPage(building, empty), /The house rules have changed, and nobody has answered since/);
    await changeQuiz(store, quiz => { quiz.rulesText = rules; quiz.rulesHash = sourceHash(rules); });
    await guest(store, {deposit: ['a']});
    const report = await store.manager(building);
    assert.equal(report.firstAttempts, 1);
    assert.equal(report.earlierAttempts, 2);
    assert.equal(report.rules[0].ruleId, 'damage-policy');
    const pool = report.rules.find(r => r.ruleId === 'pool-access')!;
    assert.deepEqual([pool.didntKnow, pool.shown], [0,1]);
    assert.deepEqual(pool.before, {didntKnow: 2, shown: 2});
    const page = managerPage(building, report);
    assert.match(page, /Before the house rules changed, 2 of 2/);
    assert.match(page, /Everyone got these right[\s\S]+open until 10:00 PM/);
    rules = '';
    const unavailable = await store.manager(building);
    assert.deepEqual(unavailable.rules, []);
    assert.match(managerPage(building, unavailable), /can&#39;t load the house rules right now/);
  } finally { await store.close(); }
});

test('two questions about one rule still count the guest once, and the quote follows the wrong choice', async () => {
  const store = new Store('memory://', readRules, now);
  await store.init();
  try {
    await changeQuiz(store, quiz => {
      const pool = quiz.questions.find(q => q.id === 'pool')!;
      quiz.questions = [
        { ...pool, id: 'pool-days', prompt: 'Which days can you swim?' },
        ...quiz.questions.filter(q => q.id !== 'deposit')
      ];
    });
    await guest(store, {pool:['a']});
    const report = await store.manager(building);
    const pool = report.rules.find(r => r.ruleId === 'pool-access')!;
    assert.deepEqual([pool.shown, pool.didntKnow, pool.wrong], [1,1,1]);
    assert.equal(pool.questions.length, 2);
    assert.equal(pool.prompt, "What's true about the pool?");
    assert.equal(pool.mostCommonWrongPick, "It's open until 10:00 PM");
    assert.equal(pool.mostCommonWrongQuote, 'The pool is open **8:00 AM to 8:00 PM**.');
  } finally { await store.close(); }
});

test('manager API counts identical questions across quiz IDs but keeps different choices and keys separate', async () => {
  const store = new Store('memory://', readRules, now);
  await store.init();
  const server = createServer(handler(store, 'http://127.0.0.1:0'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    await guest(store, {deposit:['a'], pool:['a']});
    await changeQuiz(store, quiz => { quiz.questions.find(q => q.id === 'deposit')!.id = 'money'; });
    await guest(store, {money:'unsure'});
    await guest(store, {money:[]});
    await changeQuiz(store, quiz => { quiz.questions.find(q => q.id === 'money')!.options[0].text = 'No <deposit>'; });
    await guest(store, {});
    await changeQuiz(store, quiz => { quiz.questions.find(q => q.id === 'money')!.correctOptionIds = ['c']; });
    await guest(store, {});
    const addr = server.address(); assert(addr && typeof addr !== 'string');
    const url = 'http://127.0.0.1:' + addr.port;
    const response = await fetch(url + '/api/manager?buildingId=' + building);
    assert.equal(response.status, 200);
    const report: Awaited<ReturnType<Store['manager']>> = await response.json();
    assert(!JSON.stringify(report).includes('Sample guest'));
    const row = report.rules.find(r => r.ruleId === 'damage-policy')!;
    assert.deepEqual([row.shown, row.incomplete, row.unsure, row.leftOpen, row.before], [5,1,1,1,null]);
    assert.equal(row.questions.length, 3);
    const q = row.questions.find(q => q.shown === 3)!;
    assert.deepEqual(q.options.map(o => [o.correct, o.picked]), [[true,1],[false,0],[true,0],[false,0]]);
    assert.deepEqual([q.unsure,q.leftOpen],[1,1]);
    const pool = report.rules.find(r => r.ruleId === 'pool-access')!;
    assert.equal(pool.mostCommonWrongQuote, 'The pool is open **8:00 AM to 8:00 PM**.');
    const page = await (await fetch(url + '/manager?building=' + building)).text();
    assert.match(page, /10:00 PM[^<]*<\/p>\s*<blockquote[^>]*>&ldquo;The pool is open 8:00 AM to 8:00 PM/);
    assert.match(page, /No &lt;deposit&gt;/);
    assert(!page.includes('<deposit>'));
    assert.match(page, /1 of 3/);
    assert.match(page, /%<\/strong>.*missed it \(\d+ of 5 guests\)/);
    // While there are few guests in all, that is said once above the list, and not at every rule.
    const few=page.indexOf('Wait until 10 guests have answered before you change a house rule.');
    assert(few>0&&few<page.indexOf('class="missed"')&&!page.includes('Few guests so far'));
    assert(page.includes('/manager/quizzes?building=')&&!page.includes('id="quiz-making"')&&!page.includes('href="/desk'));
  } finally { server.closeAllConnections(); server.close(); await store.close(); }
});

test('ranking uses the share asked even when the less common question has fewer misses',async()=>{
  const store=new Store('memory://',readRules,now);
  await store.init();
  try {
    const original=await store.currentQuiz(building);
    await changeQuiz(store,quiz=>{
      const i=quiz.questions.findIndex(q=>q.id==='pool');
      assert(i>=0);
      quiz.questions.splice(i,1);
      quiz.weights=quiz.weights.slice(0,quiz.questions.length);
    });
    for(let i=0;i<3;i++) await guest(store,{deposit:'unsure'});
    await store.db.query('UPDATE current_quizzes SET quiz_id=$1 WHERE building_id=$2',[original.id,building]);
    for(let i=0;i<2;i++) await guest(store,{pool:'unsure'});
    const report=await store.manager(building);
    assert.deepEqual(report.rules.slice(0,2).map(r=>[r.ruleId,r.didntKnow,r.shown]),[['pool-access',2,2],['damage-policy',3,5]]);
  } finally {await store.close();}
});

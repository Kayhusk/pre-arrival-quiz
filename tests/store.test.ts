import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Store } from './store-fixture.ts';
import type { Quiz } from '../src/model.ts';
import { resultPage, h } from '../src/views.ts';
import { deskPage, managerPage } from '../src/staff.ts';
import { readRules } from '../src/rules.ts';
import { config } from '../src/config.ts';
import { dayInZone } from '../src/dates.ts';

const allRight = (quiz: Quiz) => Object.fromEntries(quiz.questions.map(q => [q.id, { optionIds: q.correctOptionIds, unsure: false }]));
const testClock=()=>new Date('2026-12-29T17:00:00Z');

test('desk actions reject an old colleague page and undo only one transition', async () => {
  const store=new Store('memory://',undefined,testClock); await store.init();
  try {
    const arrival=await store.createArrival({buildingId:'harbor-lofts',guestName:'Demo desk',arrivalDate:'2026-12-30'});
    await store.mark(arrival.id,null,'sent','A',0);
    await store.mark(arrival.id,null,'settled','B',1);
    await assert.rejects(()=>store.mark(arrival.id,null,'undo','A',1),/desk line has changed/);
    let row=(await store.desk('harbor-lofts'))[0]; assert(row.actions.settledAt);
    await store.mark(arrival.id,null,'undo','B',2);
    row=(await store.desk('harbor-lofts'))[0]; assert(row.actions.messageSentAt); assert.equal(row.actions.settledAt,null);
    await store.mark(arrival.id,null,'undo','B',3);
    row=(await store.desk('harbor-lofts'))[0]; assert.equal(row.actions.messageSentAt,null);
    await assert.rejects(()=>store.mark('missing',null,'sent','',0),/arrival is not available/);
  } finally { await store.close(); }
});

test('booking dates use building time and invisible formatting is removed before validating names', async () => {
  const store=new Store('memory://',undefined,testClock); await store.init();
  try {
    for(const arrivalDate of ['2020-01-01','9999-12-31']) await assert.rejects(()=>store.createArrival({buildingId:'pine-court',guestName:'Demo',arrivalDate}),/Choose a day from today/);
    await assert.rejects(()=>store.createArrival({buildingId:'pine-court',guestName:'\u200b\u202e',arrivalDate:'2026-12-30'}),/visible/);
    const guest=await store.createArrival({buildingId:'pine-court',guestName:'A\u202eB',arrivalDate:'2026-12-30'}); assert.equal(guest.guestName,'AB');
  } finally { await store.close(); }
});

test('source changes pause new guests in one building; existing attempts and cached source stay readable', async () => {
  let changed=false,missing=false;
  const source=(id:string)=>{ if(id==='harbor-lofts'&&missing) throw new Error('not available'); return readRules(id)+(changed&&id==='harbor-lofts'?'\nAn added exception changes the rules.':''); };
  const store=new Store('memory://',source,testClock); await store.init();
  try {
    const old=await store.createArrival({buildingId:'harbor-lofts',guestName:'Before change',arrivalDate:'2026-12-30'});
    const first=await store.start(old.token); changed=true;
    const next=await store.createArrival({buildingId:'harbor-lofts',guestName:'After change',arrivalDate:'2026-12-30'});
    await assert.rejects(()=>store.start(next.token),/paused/);
    assert.equal((await store.start(old.token)).id,first.id);
    assert((await store.availableQuiz('pine-court')).questions.length);
    missing=true;
    assert.equal((await store.rules('harbor-lofts')).cached,true);
    await assert.rejects(()=>store.start(next.token),/paused/);
  } finally { await store.close(); }
});

test('manager distinguishes missed right options; all three surfaces keep arrival context and friendly dates', async () => {
  const store = new Store('memory://',undefined,testClock); await store.init();
  try {
    const arrival = await store.createArrival({buildingId:'pine-court',guestName:'Late demo',arrivalDate:'2026-12-30'});
    const attempt = await store.start(arrival.token), quiz = await store.quiz(attempt.quizId);
    const answers = allRight(quiz);
    const deposit = quiz.questions.find(q=>q.id==='deposit')!;
    assert.equal(deposit.correctOptionIds.length,2);
    answers.deposit = {optionIds:deposit.correctOptionIds.slice(0,1),unsure:false};
    delete answers.arrival;
    const saved = await store.save(arrival.token,attempt.id,0,answers);
    const sent = await store.submit(arrival.token,attempt.id,saved.revision,true);
    const report = await store.manager('pine-court'), rule = report.rules.find(r=>r.ruleId===deposit.ruleId)!;
    assert.equal(rule.wrong,0);
    assert.equal(rule.incomplete,1);
    assert.equal(rule.didntKnow,1);
    assert(managerPage('pine-court',report,testClock()).includes('1 missed part of it'));
    const rows = await store.desk('pine-court','2026-12-29');
    assert(rows[0].message.includes('tomorrow, Wed, Dec 30'));
    assert(rows[0].message.includes('\n'));
    const guest = resultPage(arrival,sent,quiz,quiz,false,testClock()), desk = deskPage('pine-court',rows,'http://127.0.0.1:8813',testClock());
    // The keys come first, then the hours: nobody hands them over after 11:00 PM.
    const keys = 'There is no self check-in: the concierge meets you', hours = 'the concierge, who is on site from 7:00 AM to 11:00 PM';
    for (const surface of [guest,desk,rows[0].message]) {
      assert(surface.includes(h(keys)) && surface.indexOf(h(keys)) < surface.indexOf(h(hours)));
      assert(!surface.includes('If you arrive before that'));
    }
  } finally { await store.close(); }
});

test('both buildings: draft reload, uncertainty, immutable submit and repeated send', async () => {
  const store = new Store('memory://',undefined,testClock); await store.init();
  try {
    for (const buildingId of ['harbor-lofts', 'pine-court']) {
      const arrival = await store.createArrival({ buildingId, guestName: 'Demo guest', arrivalDate: '2026-12-30' });
      const [a, same] = await Promise.all([store.start(arrival.token), store.start(arrival.token)]);
      assert.equal(a.id, same.id);
      const quiz = await store.quiz(a.quizId);
      const saved = await store.save(arrival.token, a.id, 0, allRight(quiz));
      assert.deepEqual((await store.attempt(arrival.token, a.id)).answers, saved.answers);
      await assert.rejects(() => store.save(arrival.token, a.id, 0, {}), /older/);
      const [sent, repeated] = await Promise.all([store.submit(arrival.token, a.id, saved.revision), store.submit(arrival.token, a.id, saved.revision)]);
      assert.equal(sent.result!.finalScore, 4);
      assert.equal(sent.submittedAt, repeated.submittedAt);
      assert.equal((await store.manager(buildingId)).firstAttempts, 1);
      await assert.rejects(() => store.save(arrival.token, a.id, sent.revision, {}), /already/);
      const foreign = await store.createArrival({ buildingId, guestName: 'Other guest', arrivalDate: '2026-12-30' });
      await assert.rejects(() => store.attempt(foreign.token, a.id), /does not belong/);
    }
  } finally { await store.close(); }
});

test('open differs from unsure; one locked try drives desk and manager', async () => {
  const store = new Store('memory://',undefined,testClock); await store.init();
  try {
    const arrival = await store.createArrival({ buildingId: 'harbor-lofts', guestName: 'Demo van', arrivalDate: '2026-12-30' });
    const first = await store.start(arrival.token);
    const quiz = await store.quiz(first.quizId);
    const saved = await store.save(arrival.token, first.id, 0, { parking: { optionIds: ['a'], unsure: true } });
    await assert.rejects(() => store.submit(arrival.token, first.id, saved.revision), /still open/);
    const sent = await store.submit(arrival.token, first.id, saved.revision, true);
    assert.equal(sent.answers.parking.unsure, true);
    assert.deepEqual(sent.answers.parking.optionIds, ['a']);
    assert.equal(sent.answers.gym.leftOpen, true);
    let desk = (await store.desk('harbor-lofts'))[0];
    assert.equal(desk.state, 'settle');
    await store.mark(arrival.id, first.id, 'sent', 'AB',0);
    desk = (await store.desk('harbor-lofts'))[0];
    assert(desk.actions.messageSentAt);
    assert.equal(desk.actions.settledAt, null);
    await store.mark(arrival.id, first.id, 'settled', 'CD',1);
    await assert.rejects(() => store.start(arrival.token, true), /one locked try/);
    assert.equal((await store.start(arrival.token)).id, first.id);
    desk = (await store.desk('harbor-lofts'))[0];
    assert.equal(desk.state, 'settle');
    assert(desk.actions.settledAt);
    assert.equal((await store.manager('harbor-lofts')).firstAttempts, 1);
    const manager = await store.manager('harbor-lofts');
    assert.equal(manager.rules.find(q => q.ruleId === 'garage-booking')!.unsure, 1);
    assert.equal(manager.rules.find(q => q.ruleId === 'garage-booking')!.wrong, 0);
    assert.equal(manager.rules.find(q => q.ruleId === 'quiet-hours')!.leftOpen, 1);
    await assert.rejects(() => store.mark(arrival.id, 'other-attempt', 'settled', 'AB',2), /new answers/);
    assert.deepEqual((await store.attempt(arrival.token, first.id)).result, sent.result);
  } finally { await store.close(); }
});

test('snapshots, saved picks and frozen weights survive close and a fresh database instance', async () => {
  const path = new URL(`../.test-data/persistence-${randomUUID()}/`, import.meta.url).pathname;
  await mkdir(path, { recursive: true });
  let store = new Store(path,undefined,testClock); await store.init();
  const arrival = await store.createArrival({ buildingId: 'pine-court', guestName: 'Persistent demo', arrivalDate: '2026-12-30' });
  const first = await store.start(arrival.token);
  const saved = await store.save(arrival.token, first.id, 0, { 'late-check-out': { optionIds: ['a', 'b'], unsure: false } });
  const quiz = await store.quiz(first.quizId);
  await store.close();
  store = new Store(path,undefined,testClock); await store.init();
  try {
    assert.deepEqual((await store.attempt(arrival.token, first.id)).answers, saved.answers);
    assert.deepEqual((await store.quiz(first.quizId)).weights, quiz.weights);
    assert.equal((await store.start(arrival.token)).id, first.id);
  } finally { await store.close(); }
});

test('the desk offers to sort something out only if there is something to sort out', async () => {
  const store = new Store('memory://',undefined,testClock); await store.init();
  try {
    const ending = async (guestName: string, missed: string[]) => {
      const arrival = await store.createArrival({buildingId:'pine-court',guestName,arrivalDate:'2026-12-30'});
      const attempt = await store.start(arrival.token), answers = allRight(await store.quiz(attempt.quizId));
      for (const id of missed) { assert(answers[id]); answers[id] = {optionIds:[],unsure:true}; }
      const saved = await store.save(arrival.token,attempt.id,0,answers); await store.submit(arrival.token,attempt.id,saved.revision,true);
      return (await store.desk('pine-court')).find(r=>r.arrival.id===arrival.id)!.message.split('\n\n').at(-1);
    };
    assert.equal(await ending('Only arrival',['arrival']),'Questions? Just reply here.');
    assert.equal(await ending('Arrival and dog',['arrival','dogs']),'Please reply here and we will sort it out before you come.');
    assert.equal(await ending('Only dog',['dogs']),'Please reply here and we will sort it out before you come.');
  } finally { await store.close(); }
});

test('the desk asks the database the same few questions for one guest and for thirty', async () => {
  const store = new Store('memory://'); await store.init();
  try {
    const count = async () => {
      let asked = 0; const query = store.db.query;
      store.db.query = ((...args: Parameters<typeof query>) => { asked++; return query.apply(store.db, args); }) as typeof query;
      try { return { rows: await store.desk('harbor-lofts'), asked }; } finally { store.db.query = query; }
    };
    const book = async (i: number) => {
      const arrival = await store.createArrival({ buildingId: 'harbor-lofts', guestName: `Guest ${i}`, arrivalDate: dayInZone(config.buildings[0].timeZone, new Date()) });
      if (i % 3 === 0) return;
      if (i % 3 === 1) await store.mark(arrival.id, null, 'settled', 'AB', 0);
      const attempt = await store.start(arrival.token); await store.submit(arrival.token, attempt.id, 0, true);
      if (i % 3 === 2) await store.mark(arrival.id, attempt.id, 'sent', '', 0);
    };
    await book(1); const one = await count();
    for (let i = 2; i <= 30; i++) await book(i);
    const thirty = await count();
    assert.equal(thirty.rows.length, 30); assert.equal(thirty.asked, one.asked); assert(one.asked <= 4);
    const of = (i: number) => thirty.rows.find(r => r.arrival.guestName === `Guest ${i}`)!;
    // Settled before the answers came: open again, with the new answers. Sent: stays sent. No answers: nothing carried over.
    assert(of(1).reopened && of(1).state === 'settle' && !of(1).actions.settledAt && of(1).actions.revision === 0);
    assert(!of(2).reopened && of(2).actions.messageSentAt && of(2).actions.revision === 1);
    assert(of(3).attempt === null && of(3).state === 'none' && !of(3).actions.messageSentAt);
  } finally { await store.close(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store.ts';
import type { Quiz } from '../src/model.ts';
import { resultPage, h } from '../src/views.ts';
import { deskPage, managerPage } from '../src/staff.ts';

const allRight = (quiz: Quiz) => Object.fromEntries(quiz.questions.map(q => [q.id, { optionIds: q.correctOptionIds, unsure: false }]));

test('manager distinguishes missed right options; all three surfaces keep arrival context and friendly dates', async () => {
  const store = new Store(); await store.init();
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
    assert(managerPage('pine-court',report).includes('1 missed part of it'));
    const rows = await store.desk('pine-court','2026-12-29');
    assert(rows[0].message.includes('tomorrow, Wed, Dec 30'));
    assert(rows[0].message.includes('\n'));
    const guest = resultPage(arrival,sent,quiz,quiz), desk = deskPage('pine-court',rows,'http://127.0.0.1:8813');
    const context = 'If you arrive before that, you can leave your bags with the concierge, who is on site from 7:00 AM to 11:00 PM.';
    for (const surface of [guest,desk,rows[0].message]) assert(surface.includes(h(context)),context);
  } finally { await store.close(); }
});

test('both buildings: draft reload, uncertainty, immutable submit and repeated send', async () => {
  const store = new Store(); await store.init();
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
  const store = new Store(); await store.init();
  try {
    const arrival = await store.createArrival({ buildingId: 'harbor-lofts', guestName: 'Demo van', arrivalDate: '2026-12-30' });
    const first = await store.start(arrival.token);
    const quiz = await store.quiz(first.quizId);
    const saved = await store.save(arrival.token, first.id, 0, { parking: { optionIds: ['a'], unsure: true } });
    await assert.rejects(() => store.submit(arrival.token, first.id, saved.revision), /still open/);
    const sent = await store.submit(arrival.token, first.id, saved.revision, true);
    assert.equal(sent.answers.parking.unsure, true);
    assert.deepEqual(sent.answers.parking.optionIds, []);
    assert.equal(sent.answers.gym.leftOpen, true);
    let desk = (await store.desk('harbor-lofts'))[0];
    assert.equal(desk.state, 'settle');
    await store.mark(arrival.id, first.id, 'sent', 'AB');
    desk = (await store.desk('harbor-lofts'))[0];
    assert(desk.actions.messageSentAt);
    assert.equal(desk.actions.settledAt, null);
    await store.mark(arrival.id, first.id, 'settled', 'CD');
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
    await assert.rejects(() => store.mark(arrival.id, 'other-attempt', 'settled', 'AB'), /new answers/);
    assert.deepEqual((await store.attempt(arrival.token, first.id)).result, sent.result);
  } finally { await store.close(); }
});

test('snapshots, saved picks and frozen weights survive close and a fresh database instance', async () => {
  const path = new URL(`../.test-data/persistence-${randomUUID()}/`, import.meta.url).pathname;
  await mkdir(path, { recursive: true });
  let store = new Store(path); await store.init();
  const arrival = await store.createArrival({ buildingId: 'pine-court', guestName: 'Persistent demo', arrivalDate: '2026-12-30' });
  const first = await store.start(arrival.token);
  const saved = await store.save(arrival.token, first.id, 0, { 'late-check-out': { optionIds: ['a', 'b'], unsure: false } });
  const quiz = await store.quiz(first.quizId);
  await store.close();
  store = new Store(path); await store.init();
  try {
    assert.deepEqual((await store.attempt(arrival.token, first.id)).answers, saved.answers);
    assert.deepEqual((await store.quiz(first.quizId)).weights, quiz.weights);
    assert.equal((await store.start(arrival.token)).id, first.id);
  } finally { await store.close(); }
});

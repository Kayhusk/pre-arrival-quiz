import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from './store-fixture.ts';
import { deskPage, managerPage } from '../src/staff.ts';
import { addDays, dayInZone, shortDay } from '../src/dates.ts';
import { getBuilding } from '../src/config.ts';
import { h, start } from '../src/views.ts';

const today = dayInZone(getBuilding('harbor-lofts').timeZone);
async function guest(store: Store, name: string, days: number, wrong: string[] | null, unsure: string[] = []) {
  const arrival = await store.createArrival({ buildingId: 'harbor-lofts', guestName: name, arrivalDate: addDays(today, days) });
  if (!wrong) return arrival;
  const attempt = await store.start(arrival.token), quiz = await store.quiz(attempt.quizId);
  const answers = Object.fromEntries(quiz.questions.map(q => [q.id, unsure.includes(q.id) ? { optionIds: [], unsure: true }
    : { optionIds: wrong.includes(q.id) ? [q.options.find(o => !q.correctOptionIds.includes(o.id))!.id] : q.correctOptionIds, unsure: false }]));
  const saved = await store.save(arrival.token, attempt.id, 0, answers);
  await store.submit(arrival.token, attempt.id, saved.revision);
  return arrival;
}

test('the desk goes by day: today first, each date once, whoever has an action is counted', async () => {
  const store = new Store(); await store.init();
  try {
    await guest(store, 'Tomorrow Settle', 1, ['parking', 'animals', 'early-check-in', 'gym']);
    await guest(store, 'Tomorrow None', 1, null);
    await guest(store, 'Today None', 0, null);
    await guest(store, 'Later Settle', 6, ['parking']);
    const page = deskPage('harbor-lofts', await store.desk('harbor-lofts'), 'http://127.0.0.1:8813');
    const at = ['>Today None<', '>Tomorrow Settle<', '>Tomorrow None<', '>Later Settle<'].map(name => page.indexOf(name));
    assert(at.every(i => i > 0)); assert.deepEqual(at, at.toSorted((a, b) => a - b));
    assert.equal(page.split('<h2>Tomorrow').length - 1, 1);
    assert(page.includes('1 to contact, 2 without the quiz, 1 later'));
    // What the guest believed and all three rules stand on the card, the gym stays in the fold.
    const card = page.slice(page.indexOf('>Tomorrow Settle<'), page.indexOf('>Tomorrow None<')), open = card.slice(0, card.indexOf('<details>'));
    assert(open.includes('Picked “A spot is included in your reservation”'));
    for (const condition of ["If you're coming by car", "If you're bringing an animal", 'If you want to check in early']) assert(open.includes(h(condition)));
    assert(!open.includes('gym') && card.includes('Also didn&#39;t know: Gym'));
  } finally { await store.close(); }
});

test('a settled guest keeps the whole card, and the page opens there with a word on what happened', async () => {
  const store = new Store(); await store.init();
  try {
    const arrival = await guest(store, 'Settled Guest', 1, ['parking', 'animals', 'gym', 'noise']);
    const row = async () => (await store.desk('harbor-lofts'))[0];
    const render = async (did = '') => deskPage('harbor-lofts', await store.desk('harbor-lofts'), 'http://127.0.0.1:8813', new Date(), { guest: did && arrival.id, did });
    const before = await render(), topics = /Also didn&#39;t know: [^<]+/.exec(before)![0];
    await store.mark(arrival.id, (await row()).attempt!.id, 'settled', '', 0);
    const after = await render('settled');
    assert(after.includes(topics) && after.includes(h("If you're coming by car")) && after.includes('<textarea'));
    assert(after.includes('<details class="nothing" open>') && after.includes('Marked as settled.') && after.includes('value="undo"'));
    assert((await render()).includes('<details class="nothing">'), 'closed when nobody was just settled');
    // The address stays in the browser: after an undo it must not claim the guest is still settled.
    await store.mark(arrival.id, (await row()).attempt!.id, 'undo', '', 1);
    assert(!(await render('settled')).includes('class="did"') && (await render('undo')).includes('Undone.'));
    assert(!(await render('toString')).includes('class="did"'));
  } finally { await store.close(); }
});

test('changed house rules are said once and never look like an empty desk', async () => {
  const store = new Store(); await store.init();
  try {
    await guest(store, 'One', 0, ['parking']); await guest(store, 'Two', 1, null);
    store.source = () => 'Other rules';
    const page = deskPage('harbor-lofts', await store.desk('harbor-lofts'), 'http://127.0.0.1:8813');
    assert(page.includes('2 on hold') && !page.includes('Nothing to settle'));
    assert.equal(page.split('House rules changed.').length - 1, 1);
    assert(!page.includes('data-copy'));
  } finally { await store.close(); }
});

test('equal numbers on the manager page: the wrong belief comes before the gap', async () => {
  const store = new Store(); await store.init();
  try {
    await guest(store, 'One', 0, ['noise'], ['gym']);
    const report = await store.manager('harbor-lofts');
    assert.deepEqual(report.rules.slice(0, 2).map(r => [r.didntKnow, r.wrong]), [[1, 1], [1, 0]]);
    const page = managerPage('harbor-lofts', report);
    assert(page.includes('1 guest so far. Wait for 10 before you change anything.'));
    assert(page.includes('Counted: every arrival on'));
  } finally { await store.close(); }
});

test('the year appears as soon as it is not the current one', () => {
  assert.equal(shortDay('2026-12-31', '2026-12-29'), 'Thu, Dec 31');
  assert.equal(shortDay('2027-01-01', '2026-12-29'), 'Fri, Jan 1, 2027');
});

test('the welcome page says whom it is for and when they arrive, and does not mention a score', async () => {
  const store = new Store(); await store.init();
  try {
    const arrival = await guest(store, 'Ana', 1, null), page = start(arrival, await store.currentQuiz('harbor-lofts'), null);
    assert(page.includes('Ana, you arrive tomorrow, '));
    assert(page.includes('Check-in opens at 4:00 PM.') && !page.includes('&ldquo;Check-in'));
    assert(page.includes('The front desk sees your answers') && !page.includes('score'));
  } finally { await store.close(); }
});

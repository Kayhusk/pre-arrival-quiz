import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from './store-fixture.ts';
import { deskPage, managerPage } from '../src/staff.ts';
import { addDays, dayInZone, shortDay } from '../src/dates.ts';
import { getBuilding } from '../src/config.ts';
import { h, resultPage, start } from '../src/views.ts';
import { readRules } from '../src/rules.ts';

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

test('one changed word elsewhere on the rules page takes nothing from the desk', async () => {
  const store = new Store(); await store.init();
  try {
    await guest(store, 'One', 0, ['parking', 'noise']); await guest(store, 'Two', 1, null); await guest(store, 'Three', 1, []);
    const render = async () => deskPage('harbor-lofts', await store.desk('harbor-lofts'), 'http://127.0.0.1:8813');
    const before = await store.desk('harbor-lofts');
    store.source = id => readRules(id).replace('never in the chute.', 'and never in the chute.');
    const page = await render(), after = await store.desk('harbor-lofts');
    assert.equal(after[0].message, before[0].message); assert(page.includes('1 to contact, 1 without the quiz') && page.includes('Copy message'));
    assert.equal(page.split('The house rules page has changed.').length - 1, 1); assert(page.includes('Everything these guests were told is still on it'));
    assert(!page.includes('no longer says it') && page.includes('Knew every rule'));
    // The quiz is paused for whoever hasn't started, so the desk offers the rules and not a link that leads nowhere.
    assert(page.includes('take the quiz until it fits the page again') && page.includes('Copy house rules') && !page.includes('Copy quiz link'));
    assert(after.find(r => r.arrival.guestName === 'Two')!.message.endsWith('/rules/harbor-lofts'));
  } finally { await store.close(); }
});

test('a changed sentence is marked with what the guest was told, and never goes into a message', async () => {
  const store = new Store(); await store.init();
  try {
    await guest(store, 'Van', 1, ['parking']); await guest(store, 'Early', 1, ['early-check-in']); await guest(store, 'Knew it', 1, []);
    store.source = id => readRules(id).replace('taller than **2.0 m**', 'taller than **1.8 m**').replace('Early check-in is possible only if', 'Early check-in costs $20 and is possible only if');
    const rows = await store.desk('harbor-lofts'), row = (name: string) => rows.find(r => r.arrival.guestName === name)!;
    const page = deskPage('harbor-lofts', rows, 'http://127.0.0.1:8813');
    const card = (name: string) => { const at = page.indexOf(`>${name}<`), end = page.indexOf('<li class="arrival', at); return page.slice(at, end < 0 ? undefined : end); };
    // One of two sentences still stands: it goes into the message, the other doesn't.
    assert(row('Van').message.includes('A spot must be booked in advance') && !row('Van').message.includes('2.0 m'));
    assert(card('Van').includes('The rules page no longer says it:') && card('Van').includes('Vehicles taller than 2.0 m') && card('Van').includes('Copy message') && card('Van').includes('leaves out what has changed'));
    // Nothing left: no message, but the buttons and a next step.
    assert.equal(row('Early').message, '');
    assert(!card('Early').includes('data-copy') && card('Early').includes('value="sent"') && card('Early').includes('value="settled"') && card('Early').includes('write to the guest yourself'));
    // Somebody who answered right was told the old sentence too.
    assert.equal(row('Knew it').state, 'settle'); assert(card('Knew it').includes('Knew it as it was then') && card('Knew it').includes('Knew 8 of 8 rules'));
    assert(page.includes('3 guests were told something that is no longer on it'));
  } finally { await store.close(); }
});

test('a rules page that cannot be read keeps the desk, says since when, and is never called changed', async () => {
  let now = new Date('2026-12-29T14:00:00Z');
  const store = new Store('memory://', undefined, () => now); await store.init();
  try {
    const arrival = await store.createArrival({ buildingId: 'harbor-lofts', guestName: 'Van', arrivalDate: '2026-12-30' }), attempt = await store.start(arrival.token);
    await store.submit(arrival.token, attempt.id, 0, true);
    const before = await store.desk('harbor-lofts');
    store.source = () => { throw new Error('down'); };
    now = new Date('2026-12-29T14:05:00Z'); await store.desk('harbor-lofts'); now = new Date('2026-12-29T15:00:00Z');
    const rows = await store.desk('harbor-lofts'), page = deskPage('harbor-lofts', rows, 'http://127.0.0.1:8813', now);
    assert.equal(rows[0].message, before[0].message); assert(page.includes('1 to contact') && page.includes('Copy message'));
    assert(page.includes('read since Tue, Dec 29, 9:05 AM. Everything here stands as on the page from Tue, Dec 29, 9:00 AM.')); assert(!page.includes('has changed'));
    const guest = resultPage(arrival, (await store.attempt(arrival.token, attempt.id)), rows[0].quiz!, { rulesText: (await store.rules('harbor-lofts')).text }, false, now);
    assert(!guest.includes('has changed') && guest.includes('Before you arrive'));
    // The questions still fit the page we last read, so a new guest can start.
    const next = await store.createArrival({ buildingId: 'harbor-lofts', guestName: 'New', arrivalDate: '2026-12-30' }); assert(await store.start(next.token));
    store.source = readRules; assert(!deskPage('harbor-lofts', await store.desk('harbor-lofts'), 'http://127.0.0.1:8813', now).includes('be read since'));
  } finally { await store.close(); }
});

test('half past midnight in the house: yesterday stays on the page, open guests first, earlier days in a closed group', async () => {
  let now = new Date('2026-12-29T17:00:00Z');
  const store = new Store('memory://', undefined, () => now); await store.init();
  try {
    const book = async (guestName: string, arrivalDate: string, take: boolean) => {
      const arrival = await store.createArrival({ buildingId: 'harbor-lofts', guestName, arrivalDate });
      if (take) { const attempt = await store.start(arrival.token), last = (await store.quiz(attempt.quizId)).questions.find(q => !q.beforeArrival)!; await store.save(arrival.token, attempt.id, 0, { [last.id]: { optionIds: last.correctOptionIds, unsure: false } }); await store.submit(arrival.token, attempt.id, 1, true); }
    };
    await book('Late No Quiz', '2026-12-29', false); await book('Late Van', '2026-12-29', true); await book('Due Today', '2026-12-30', true);
    const render = async () => deskPage('harbor-lofts', await store.desk('harbor-lofts'), 'http://127.0.0.1:8813', now);
    now = new Date('2026-12-30T04:30:00Z'); assert(!(await render()).includes('Yesterday'), 'it is still 11:30 PM in New York');
    now = new Date('2026-12-30T05:30:00Z'); const page = await render();
    const at = ['<h2>Today', '>Due Today<', '<h2>Yesterday', '>Late Van<', '>Late No Quiz<'].map(text => page.indexOf(text));
    assert(at.every(i => i > 0)); assert.deepEqual(at, at.toSorted((a, b) => a - b));
    assert(page.includes('1 to contact, 1 still open from yesterday') && page.includes('Still to settle.') && !page.includes('Arrived in the last'));
    assert((await store.desk('harbor-lofts')).find(r => r.arrival.guestName === 'Late Van')!.message.includes('About your stay:'));
    now = new Date('2027-01-02T17:00:00Z'); const later = await render();
    assert(later.includes('<details class="later"><summary>Arrived in the last 7 days (3)</summary>') && later.includes('>Late Van<'));
    now = new Date('2027-01-20T17:00:00Z'); assert(!(await render()).includes('Late Van'));
  } finally { await store.close(); }
});

test('equal numbers on the manager page: the wrong belief comes before the gap', async () => {
  const store = new Store(); await store.init();
  try {
    await guest(store, 'One', 0, ['noise'], ['gym']);
    const report = await store.manager('harbor-lofts');
    assert.deepEqual(report.rules.slice(0, 2).map(r => [r.didntKnow, r.wrong]), [[1, 1], [1, 0]]);
    const page = managerPage('harbor-lofts', report);
    assert(page.includes('1 guest so far, too few to go by. Wait for 10 before you rewrite a rule.'));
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

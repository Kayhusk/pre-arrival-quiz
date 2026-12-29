import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Arrival, Attempt, Quiz } from '../src/model.ts';
import { recordedQuizzes, normalizeQuote } from '../src/quizzes.ts';
import { scoreQuiz } from '../src/scoring.ts';
import { h, resultPage, rulesPage, start } from '../src/views.ts';
import { partsNotTold } from '../src/rules-page.ts';
import { inReadingOrder, ruleEvidence } from '../src/evidence.ts';
import { addDays, dayInZone } from '../src/dates.ts';
import { getBuilding } from '../src/config.ts';

for (const recorded of recordedQuizzes()) {
  const arrival: Arrival = { id:'demo', buildingId:recorded.buildingId, guestName:'Ana <test>', arrivalDate:'2026-12-30', token:'example' };
  // Force a missed advance task after a known one, independently of fixture order.
  const quiz: Quiz = {...recorded, questions: recorded.questions.map((q,i) => ({ ...q, beforeArrival: i < 2 }))};
  const [known, missed] = quiz.questions;
  const wrong = missed.options.find(o => !missed.correctOptionIds.includes(o.id))!;
  const answers = Object.fromEntries(quiz.questions.map(q => [q.id, {
    optionIds: q === missed ? [wrong.id] : q.correctOptionIds, unsure: false, leftOpen: false
  }]));
  const attempt: Attempt = { id:'demo', arrivalId:arrival.id, quizId:quiz.id, number:1, revision:1,
    answers, result: scoreQuiz(quiz, answers), startedAt:'2026-12-29T10:00:00Z', submittedAt:'2026-12-29T10:01:00Z' };
  test(quiz.buildingId + ' keeps technical details off the guest page', () => {
    const page = start(arrival, quiz, null);
    assert(!page.includes(quiz.provenance));
    assert(!page.includes('{desk}'));
    assert(page.includes('booking or check-in'));
  });
  test(quiz.buildingId + ' shows corrections first with each source sentence once', () => {
    const page = resultPage(arrival, attempt, quiz, quiz);
    assert(page.includes('Ana &lt;test&gt;'));
    assert(page.includes(h(missed.condition)) && page.indexOf(h(missed.condition)) < page.indexOf(h(known.condition)));
    const evidence = missed.options.filter(o => o.id === wrong.id || missed.correctOptionIds.includes(o.id));
    for (const option of evidence) {
      const sentence = '&ldquo;' + h(normalizeQuote(option.quote)) + '&rdquo;';
      assert.equal(page.split(sentence).length - 1, 1);
    }
    assert(page.includes(h(wrong.text)));
    assert(!page.includes('retake') && !page.includes('Go through it again'));
    assert(page.includes('Open this link again'));
    assert(page.includes('Incorrect answer'));
    assert(page.includes('<h3>' + h(quiz.questions[2].prompt) + '</h3>'));
    assert(!page.includes('Also right'));
  });
  test(quiz.buildingId + ' says what to do, by which day, and that silence is fine', () => {
    const today = dayInZone(getBuilding(quiz.buildingId).timeZone);
    const later = resultPage({...arrival, arrivalDate:addDays(today,1)}, attempt, quiz, quiz);
    assert(/Is one of these about you\? Then tell the [a-z ]+ what you plan to do, before you arrive on [A-Z][a-z]{2}, /.test(later)); assert(later.includes('None of these?') && !/all set|nothing to tell/.test(later));
    assert(/tell the [a-z ]+ what you plan to do, before you arrive\./.test(resultPage({...arrival, arrivalDate:today}, attempt, quiz, quiz)));
  });
  test(quiz.buildingId + ' keeps what still stands after the page changed, and marks what does not', () => {
    const elsewhere = resultPage(arrival, attempt, quiz, {rulesText: quiz.rulesText + '\nOne more line.'});
    assert(elsewhere.includes('What you read here is still on it') && elsewhere.includes('Before you arrive') && elsewhere.includes(h(missed.condition)));
    assert(!elsewhere.includes('This rule reads differently now.'));
    const page = resultPage(arrival, attempt, quiz, {rulesText: 'Other rules'});
    assert(page.includes('Rules that read differently now are marked below.') && page.includes('Read current rules'));
    // An old sentence is never shown as a rule, only inside "What it said when you answered".
    const outside = page.replace(/<details>[^]*?<\/details>/g, '');
    assert(outside.includes('This rule reads differently now.') && !outside.includes('&ldquo;')); assert(page.includes('What it said when you answered'));
    assert(!resultPage(arrival, attempt, quiz, quiz).includes('has changed'));
  });
}

test('a rule for every guest stands first, without asking anybody to write', () => {
  const quiz = recordedQuizzes().find(q => q.buildingId === 'pine-court')!, rule = quiz.questions.find(q => q.everyone)!, b = getBuilding('pine-court');
  const page = (q: Quiz) => {
    const answers = Object.fromEntries(q.questions.map(x => [x.id, { optionIds: [], unsure: true, leftOpen: false }]));
    return resultPage({ id:'demo', buildingId:q.buildingId, guestName:'Ana', arrivalDate:'2026-12-30', token:'example' },
      { id:'demo', arrivalId:'demo', quizId:q.id, number:1, revision:1, answers, result:scoreQuiz(q, answers), startedAt:'2026-12-29T10:00:00Z', submittedAt:'2026-12-29T10:01:00Z' }, q, q, false, new Date('2026-12-29T17:00:00Z'));
  };
  const all = page(quiz), at = (text: string) => { const i = all.indexOf(text); assert(i > 0, text); return i; };
  const order = ['Before you arrive</h2>', 'This goes for every guest.', `<h3>${h(rule.condition)}</h3>`, 'Is one of these about you? Then tell the concierge what you plan to do, before you arrive on Wed, Dec 30. They already have your answers. Just reply to the message that brought you here.', 'If you&#39;re bringing a second car</h3>', 'If you&#39;re bringing a dog</h3>', 'None of these?', 'What we didn’t ask</h2>', 'Good to know for your stay</h2>'].map(at);
  assert.deepEqual(order, order.toSorted((a, c) => a - c));
  const only = page({ ...quiz, questions: quiz.questions.map(q => ({ ...q, beforeArrival: !!q.everyone })) });
  assert(only.includes('This goes for every guest.') && !only.includes('Is one of these about you?') && !only.includes('None of these?'));
  const none = page({ ...quiz, questions: quiz.questions.map(({ everyone, ...q }) => q) });
  assert(!none.includes('This goes for every guest.') && none.includes('Is one of these about you?'));
  const contact = b.deskContact;
  try { b.deskContact = 'tel:+15550100'; const called = page(quiz); assert(called.includes('href="tel:+15550100"') && !called.includes('Just reply')); }
  finally { b.deskContact = contact; }
});

test('the check-in line on the welcome page goes when the rules page no longer has it', () => {
  for (const quiz of recordedQuizzes()) {
    const guest: Arrival = { id:'demo', buildingId:quiz.buildingId, guestName:'Ana', arrivalDate:'2026-12-30', token:'example' }, now = new Date('2026-12-29T17:00:00Z');
    const line = h(normalizeQuote(getBuilding(quiz.buildingId).intro)); assert(line);
    assert(start(guest, quiz, null, now).includes(line));
    assert(!start(guest, quiz, null, now, quiz.rulesText.replace(/\*\*[34]:00 PM\*\*/, '**5:00 PM**')).includes(line));
  }
});

const live = (JSON.parse(readFileSync('fixtures/checked-live.json', 'utf8')) as Quiz[]).find(q => q.buildingId === 'harbor-lofts')!;
const told = (quiz: Quiz) => quiz.questions.flatMap(q => q.quotes);
/** Everything right, except what `picks` says for a question. */
const result = (quiz: Quiz, picks: Record<string, string[]> = {}, rulesText = quiz.rulesText) => {
  const answers = Object.fromEntries(quiz.questions.map(q => [q.id, { optionIds: picks[q.id] ?? q.correctOptionIds, unsure: false, leftOpen: false }]));
  return resultPage({ id:'demo', buildingId:quiz.buildingId, guestName:'Dana', arrivalDate:'2026-12-30', token:'example' },
    { id:'demo', arrivalId:'demo', quizId:quiz.id, number:1, revision:1, answers, result:scoreQuiz(quiz, answers), startedAt:'2026-12-29T10:00:00Z', submittedAt:'2026-12-29T10:01:00Z' }, quiz, { rulesText }, false, new Date('2026-12-29T17:00:00Z'));
};

test('the result names every part of the rules it did not ask about, and links to it', () => {
  const parts = partsNotTold(live.rulesText, told(live)), page = result(live), rules = rulesPage(live.buildingId, live.rulesText, '/');
  assert.deepEqual(parts.filter(p => !p.some).map(p => p.title), ['Guests and visitors', 'Trash and recycling', 'Amenities', 'Emergencies']);
  // Only smoking was asked, not pets.
  assert.deepEqual(parts.filter(p => p.some).map(p => p.title), ['Parking', 'Smoking and pets', 'Deposits and damages']);
  for (const part of parts) { assert(page.includes(`#${part.id}">${h(part.title)}</a>`)); assert(rules.includes(` id="${part.id}">${h(part.title)}</h2>`)); }
  assert(!page.includes('all set') && page.includes('8 questions can’t cover all the house rules.'));
  // A new sentence is a rule nobody told this guest.
  assert(partsNotTold(live.rulesText.replace('## Parking', '- No drums at any hour.\n## Parking'), told(live)).some(p => p.title === 'Noise' && p.some));
  assert.deepEqual(partsNotTold('no headings here\nonly lines', []), []);
  assert.deepEqual(partsNotTold('# A\nHello.\n## B\n| x | y |\n|---|---|\n| No dogs | ever |\n## C\nQuiet at ten. No drums.\n## D\n', ['Quiet at ten.']).map(p => [p.title, p.some]), [['B', false], ['C', true]]);
  const many = result({ ...live }, {}, live.rulesText + Array.from({ length: 12 }, (_, i) => `\n## Extra ${i}\nSomething.`).join(''));
  assert(many.includes('We didn’t ask about: 16 headings</summary>'));
});

test('no words are quoted twice, and a partly right answer says at once what was missing', () => {
  for (const quiz of [live, ...recordedQuizzes()]) for (const question of quiz.questions) {
    const quotes = ruleEvidence(question).map(q => q.replace(/[.!?]$/, ''));
    quotes.forEach((q, i) => assert(!quotes.some((other, j) => i !== j && other.includes(q)), q));
  }
  const parking = live.questions.find(q => q.correctOptionIds.length === 2 && q.beforeArrival)!, [first, second] = parking.correctOptionIds;
  const page = result(live, { [parking.id]: [first] });
  assert(page.includes(`<p class="status partly">${h(`Right, and there was one more: “${parking.options.find(o => o.id === second)!.text}”`)}</p>`));
  const known = live.questions.filter(q => q !== parking);
  assert(known.some(q => q.beforeArrival)); assert(page.includes(`The other answers you got right (${known.filter(q => !q.beforeArrival).length})`));
  assert(result({ ...live, questions: live.questions.map(q => ({ ...q, beforeArrival: false })) }).includes(`Answers you got right (${live.questions.length})`));
});

test('what cannot come at all stands before what has to be booked under the same heading', () => {
  const quiz = structuredClone(live), parking = quiz.questions.find(q => q.section === 'Parking')!, check = quiz.generation!.checked!.find(c => c.question.id === parking.id)!;
  const tall = { ...parking, id: 'tall', ruleId: 'tall', prompt: 'You come in a tall van?' };
  quiz.questions.unshift(tall); quiz.weights.unshift(0.1);
  check.arrivalVerdict.probabilities = { ...check.arrivalVerdict.probabilities, bring: 0.1 };
  quiz.generation!.checked!.push({ ...check, question: tall, arrivalVerdict: { ...check.arrivalVerdict, probabilities: { ...check.arrivalVerdict.probabilities, bring: 0.9 } } });
  const order = inReadingOrder(quiz, quiz.questions).map(q => q.id);
  assert.equal(order.indexOf(parking.id) - order.indexOf('tall'), 1);
});

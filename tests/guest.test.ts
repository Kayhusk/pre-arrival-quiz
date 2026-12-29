import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Arrival, Attempt, Quiz } from '../src/model.ts';
import { recordedQuizzes, normalizeQuote } from '../src/quizzes.ts';
import { scoreQuiz } from '../src/scoring.ts';
import { h, resultPage, start } from '../src/views.ts';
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
    assert(/Do any of the following apply to you\? Tell the [a-z ]+ before you arrive on [A-Z][a-z]{2}, /.test(later)); assert(later.includes('None of these? Then you’re all set.'));
    assert(/Tell the [a-z ]+ before you arrive\./.test(resultPage({...arrival, arrivalDate:today}, attempt, quiz, quiz)));
  });
  test(quiz.buildingId + ' does not give stale instructions after rules change', () => {
    const page = resultPage(arrival, attempt, quiz, {...quiz, rulesHash:'new'});
    assert(page.includes('Your answers are saved.'));
    assert(page.includes('Read current rules'));
    assert(!page.includes('retake'));
    assert(!page.includes('Before you arrive'));
    assert(!page.includes(h(missed.condition)));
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
  const order = ['Before you arrive</h2>', 'This goes for every guest.', `<h3>${h(rule.condition)}</h3>`, 'Do any of the following apply to you? Tell the concierge before you arrive on Wed, Dec 30. Just reply to the message that brought you here.', 'If you&#39;re bringing a second car</h3>', 'If you&#39;re bringing a dog</h3>', 'None of these?', 'Good to know for your stay</h2>'].map(at);
  assert.deepEqual(order, order.toSorted((a, c) => a - c));
  const only = page({ ...quiz, questions: quiz.questions.map(q => ({ ...q, beforeArrival: !!q.everyone })) });
  assert(only.includes('This goes for every guest.') && !only.includes('Do any of the following apply to you?') && !only.includes('None of these?'));
  const none = page({ ...quiz, questions: quiz.questions.map(({ everyone, ...q }) => q) });
  assert(!none.includes('This goes for every guest.') && none.includes('Do any of the following apply to you?'));
  const contact = b.deskContact;
  try { b.deskContact = 'tel:+15550100'; const called = page(quiz); assert(called.includes('href="tel:+15550100"') && !called.includes('Just reply')); }
  finally { b.deskContact = contact; }
});

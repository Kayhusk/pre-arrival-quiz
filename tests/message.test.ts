import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { guestMessage } from '../src/message.ts';
import type { MessageFacts } from '../src/message.ts';
import type { Issue, Quiz, Question } from '../src/model.ts';
import { recordedQuizzes } from '../src/quizzes.ts';
import { generationPanel } from '../src/generation-view.ts';
import { home, registration } from '../src/views.ts';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Store } from './store-fixture.ts';
import { enableLive } from '../src/live.ts';
import { handler } from '../src/http.ts';
import { config } from '../src/config.ts';
import type { GenerationRun } from '../src/generation-store.ts';

const quizzes = [...JSON.parse(readFileSync('fixtures/checked-live.json', 'utf8')) as Quiz[], ...recordedQuizzes()];
const issue = (question: Question, leftOpen = false): Issue => ({ question, gone: [], knew: false, result: { questionId: question.id, ruleId: question.ruleId, score: 0, missedOptionIds: question.correctOptionIds, wrongOptionIds: [], unsure: !leftOpen, leftOpen } });
const write = (issues: Issue[], more: Partial<MessageFacts> = {}) => guestMessage({ hello: 'Hi Ana, this is the front desk.', arriving: 'tomorrow, Wed, Dec 30', past: false, rules: '/rules/x', settle: true, issues, blank: false, stands: () => true, ...more });
const quoted = (message: string) => message.split('\n').filter(line => line.startsWith('"'));

test('no message says a sentence twice or has two parts with the same heading', () => {
  for (const quiz of quizzes) for (const issues of [quiz.questions, quiz.questions.filter(q => q.beforeArrival)].map(list => list.map(q => issue(q)))) {
    const message = write(issues), quotes = quoted(message), headings = message.split('\n').filter(line => line.endsWith(':'));
    assert(quotes.length); assert.equal(new Set(quotes).size, quotes.length); assert.equal(new Set(headings).size, headings.length);
    assert(message.includes("We didn't ask about everything. All the house rules: /rules/x"));
  }
  const [first] = quizzes[0].questions, twice = write([issue(first), issue({ ...first, id: 'again', quotes: ['Another rule.'], options: [] })]);
  assert.equal(twice.split(`${first.condition}:`).length, 2); assert(twice.includes('"Another rule."'));
  assert.equal(write([issue(first)], { stands: () => false }), '');
});

test('a guest who answered nothing gets a short message: read the rules, and what we have to know', () => {
  for (const quiz of quizzes.slice(0, 2)) {
    const settle = quiz.questions.filter(q => q.beforeArrival), message = write(settle.map(q => issue(q, true)), { blank: true });
    assert(message.startsWith('Hi Ana, this is the front desk. You sent the quiz without answers, so please read the house rules before you arrive tomorrow, Wed, Dec 30: /rules/x'));
    for (const q of settle.filter(q => !q.everyone)) { assert(message.includes(`- ${q.condition.replace(/^If y/, 'Y')}`)); assert(!q.quotes.some(quote => message.includes(quote.replaceAll('**', '')) && !settle.some(o => o.everyone && o.quotes.includes(quote)))); }
    assert.equal(quoted(message).length > 0, settle.some(q => q.everyone));
    assert(!/before you/.test(write(settle.map(q => issue(q, true)), { blank: true, past: true })));
  }
  assert(write([issue(quizzes[0].questions[0], true)], { blank: true, settle: false }).endsWith('Questions? Just reply here.'));
});

test('after making a quiz its questions stand open below the button, and every question left out has a plain reason', () => {
  const quiz = quizzes[0], run: GenerationRun = { id: 'r', buildingId: quiz.buildingId, startedAt: '2026-12-29T10:31:00Z', finishedAt: null, status: 'active', rulesHash: quiz.rulesHash, quizId: quiz.id,
    report: { written: 14, accepted: 10, selected: 8, rejections: [{ rule: 'secret-name', reasons: ['Option 2: contradicts below 0.8.'] }, { rule: 'b', reasons: ['Asks about the same rule.'] }, { rule: 'c', reasons: ['A complete source sentence is missing from the rules page.'] }, { rule: 'd', reasons: ['Not judged: the checker failed twice.'] }] } };
  const panel = (made: boolean) => generationPanel(quiz.buildingId, true, quiz, run, null, undefined, made).replaceAll('&#39;', "'");
  const page = panel(true);
  assert(page.includes('Your new quiz is ready.') && page.includes('<details class="questions" open>') && page.indexOf('Make a new quiz</button>') < page.indexOf('class="questions"'));
  for (const q of quiz.questions) assert(page.includes(q.prompt.replaceAll('&', '&amp;')), q.prompt);
  for (const line of ['The AI wrote 14 questions, 10 passed the check, 8 are in the quiz.', '2 passed but had no room', "1 had an answer that the rules page doesn't clearly settle.", '1 asked about a rule that another question already covers.', "1 didn't quote the rules page word for word.", "1 couldn't be checked."]) assert(page.includes(line), line);
  assert(!page.includes('secret-name') && !page.includes(quiz.rulesHash));
  const later = panel(false); assert(!later.includes('is ready') && later.includes('<details class="questions">'));
});

test('the booking form says which days can be chosen before anybody chooses one', () => {
  assert(registration('harbor-lofts', new Date('2026-12-29T17:00:00Z')).includes('id="days">From today to Tue, Jan 12, 2027.</p>'));
});

test('the button stands first on the manager page, with what it does; limits are folded, and the start page leads there', async () => {
  const quiz = quizzes[0], panel = generationPanel(quiz.buildingId, true, quiz, null), fold = panel.indexOf('Limits, and how this works');
  assert(panel.indexOf('<button class="main">Make a new quiz</button>') > 0 && panel.includes('Claude writes new questions') && panel.includes('This takes about a minute.'));
  assert(panel.indexOf('quiz-making attempts per building') > fold && fold > panel.indexOf('</form>'));
  assert(!generationPanel(quiz.buildingId, false, quiz, null).includes('<button'));
  const start = home(); assert(start.includes('Jev, a second AI, checks every answer'));
  for (const b of config.buildings) assert(start.includes(`href="/manager?building=${b.id}#quiz-making"`));
  const store = new Store('memory://'); await store.init(); enableLive(store, 'http://127.0.0.1:0', {});
  const server = createServer(handler(store, 'http://127.0.0.1:0')); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const at = server.address(); assert(at && typeof at !== 'string');
    const page = await (await fetch(`http://127.0.0.1:${at.port}/manager?building=${quiz.buildingId}`)).text();
    assert(/<main class="staff" id="content"><section class="todo" id="quiz-making">/.test(page));
  } finally { server.closeAllConnections(); server.close(); await store.close(); }
});

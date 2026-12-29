import { subjectImage } from './subjects.ts';
import { config, getBuilding } from './config.ts';
import { normalizeQuote } from './quizzes.ts';
import { t } from './text.ts';
import { ruleEvidence, needsCorrection } from './evidence.ts';
import MarkdownIt from 'markdown-it';
import type { Arrival, Attempt, Question, Quiz } from './model.ts';

export const h = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const clean = (value: string) => h(normalizeQuote(value));
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const quote = (value: string) => `<blockquote class="rule">&ldquo;${clean(value)}&rdquo;</blockquote>`;
const root = (token: string, id: string) => `/guest/${encodeURIComponent(token)}/attempts/${encodeURIComponent(id)}`;
const privacy = (desk: string) => `<details><summary>How your answers are used</summary><p>${h(t('privacy',{desk:sentenceStart(desk)}))}</p></details>`;

function layout(title: string, content: string, staff = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head><body><main class="${staff ? 'staff' : 'guest'}">${content}<footer class="foot">${h(t('demo.note'))}</footer></main></body></html>`;
}
function nav(buildingId?: string) {
  return `<nav class="steps"><a href="/">Buildings</a>${buildingId ? `<a href="/buildings/${h(buildingId)}">Guest</a><a href="/desk?building=${h(buildingId)}">Front desk</a><a href="/manager?building=${h(buildingId)}">Manager</a>` : ''}</nav>`;
}
export function home() {
  return layout('Before arrival', `<h1>A few things before your trip</h1><p>${h(t('home.text'))}</p>${config.buildings.map(b => `<section class="answer"><h2>${h(b.name)}</h2>${nav(b.id)}</section>`).join('')}`);
}
export function registration(buildingId: string) {
  const b = getBuilding(buildingId);
  return layout(b.name, `${nav(b.id)}<h1>Try ${h(b.name)}</h1><p>${h(t('try.text'))}</p><form method="post" action="/arrivals">${hidden('buildingId', b.id)}<p><label for="name">Made-up name</label><br><input class="field" id="name" name="guestName" maxlength="${config.guestNameLimit}" required autocomplete="off"></p><p><label for="date">Arrival date</label><br><input class="field" id="date" type="date" name="arrivalDate" required></p><button class="main">Open guest page</button></form>`);
}
const markdown = new MarkdownIt({html:false,linkify:false}).disable('image');
export function rulesPage(buildingId: string, source: string, back: string, cachedAt: string|null=null) {
  return layout(getBuilding(buildingId).name,`<p><a class="rules-link" href="${h(back)}">Back to your page</a></p>${cachedAt?`<p class="notice">Current rules could not be read. These are the recorded rules from ${h(cachedAt)}.</p>`:''}<article class="house-rules">${markdown.render(source)}</article><p><a class="rules-link" href="${h(back)}">Back to your page</a></p>`);
}
function sentenceStart(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function start(arrival: Arrival, quiz: Quiz, attempt: Attempt | null) {
  const b = getBuilding(arrival.buildingId);
  return layout(b.name, `
    <div class="house" aria-hidden="true"><img src="/${h(b.art || 'street.svg')}" alt="" width="480" height="188"></div>
    <h1>${h(t('guest.start.title'))} <em>${h(b.name)}</em></h1>
    ${b.intro ? quote(b.intro) : ''}
    <p>${h(t('guest.start.what', { n: quiz.questions.length, desk: b.desk }))}</p>
    <p>${h(t('guest.start.unsure'))}</p>
    <form method="post" action="/guest/${h(arrival.token)}/start">
      <button class="main">${h(t(attempt ? 'guest.start.resume' : 'guest.start.button'))}</button>
    </form>
    <p class="quiet small">${h(t('guest.start.who', {desk: sentenceStart(b.desk)}))}</p>
    ${privacy(b.desk)}`);
}

export function questionPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, index: number) {
  const question = quiz.questions[index], answer = attempt.answers[question.id];
  const path = root(arrival.token, attempt.id);
  const last = index === quiz.questions.length - 1;
  const progress = t('guest.q.progress', { k:index + 1, n:quiz.questions.length });
  return layout(progress + ' · ' + getBuilding(arrival.buildingId).name, `
    <ul class="windows" aria-hidden="true">${quiz.questions.map((q,i) => {
      const saved = attempt.answers[q.id];
      return `<li class="${saved && !saved.leftOpen ? 'lit' : ''} ${i === index ? 'here' : ''}"></li>`;
    }).join('')}</ul>
    <p class="count">${subjectImage(question, 32)}${h(progress)}</p>
    <form method="post" action="${path}/answer">
      ${hidden('revision', attempt.revision)}${hidden('questionId', question.id)}${hidden('index', index)}
      <fieldset aria-describedby="how">
        <legend><h1>${h(question.prompt)}</h1></legend>
        <p id="how" class="quiet">${h(t('guest.q.how'))}</p>
        <div class="options">${question.options.map(o => `
          <label class="option">
            <input type="checkbox" name="optionIds" value="${h(o.id)}"${answer?.optionIds.includes(o.id) ? ' checked' : ''}>
            <span>${h(o.text)}</span>
          </label>`).join('')}
        </div>
        <label class="option unsure">
          <input type="checkbox" name="notSure" value="1"${answer?.unsure ? ' checked' : ''}>
          <span>${h(t('guest.q.unsure'))}<small>${h(t('guest.q.clears'))}</small></span>
        </label>
      </fieldset>
      ${last ? `${privacy(getBuilding(arrival.buildingId).desk)}<p class="quiet small">${h(t('guest.q.sendnote'))}</p>` : ''}
      <div class="steps">
        <button class="main" name="go" value="${last ? 'send' : 'next'}">${h(t(last ? 'guest.q.send' : 'guest.q.next'))}</button>
        ${index ? `<button class="plain" name="go" value="back">${h(t('guest.q.back'))}</button>` : ''}
      </div>
    </form>`);
}

export function openQuestions(arrival: Arrival, attempt: Attempt, quiz: Quiz) {
  const open = quiz.questions.filter(q => !attempt.answers[q.id] || attempt.answers[q.id].leftOpen);
  const first = quiz.questions.findIndex(q => q.id === open[0]?.id);
  const b = getBuilding(arrival.buildingId), path = root(arrival.token, attempt.id);
  return layout('Before sending', `
    <h1>${h(t(open.length === 1 ? 'guest.open.title.one' : 'guest.open.title.many', {m:open.length}))}</h1>
    <ul class="open-list">${open.map(q => `<li>${h(q.prompt)}</li>`).join('')}</ul>
    <p>${h(t('guest.open.text', {desk:sentenceStart(b.desk)}))}</p>
    <a class="button" href="${path}?q=${Math.max(0, first)}">${h(t('guest.open.answer'))}</a>
    ${privacy(b.desk)}
    <form method="post" action="${path}/submit">
      ${hidden('revision', attempt.revision)}${hidden('confirmUnanswered', '1')}
      <button class="main">${h(t('guest.open.send'))}</button>
    </form>
    <p class="quiet small">${h(t('guest.q.sendnote'))}</p>`);
}

export function resultPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, current: Pick<Quiz,'rulesHash'>) {
  const b = getBuilding(arrival.buildingId);
  const rules = `/rules/${h(b.id)}?guest=${encodeURIComponent(arrival.token)}`;
  const title = h(t('guest.done.title', {name:arrival.guestName}));
  const when = attempt.submittedAt && new Intl.DateTimeFormat('en-US', {
    timeZone:b.timeZone, dateStyle:'medium', timeStyle:'short'
  }).format(new Date(attempt.submittedAt));
  const header = `<h1>${title}</h1>${when ? `<p class="quiet small">${h(t('guest.done.sent',{desk:sentenceStart(b.desk), date:when}))}</p>` : ''}`;
  const reopen = `<p class="quiet small">${h(t('guest.done.reopen'))}</p>`;
  if (current.rulesHash !== quiz.rulesHash) {
    return layout('Your answers', `${header}<p class="notice">${h(t('guest.changed'))}</p>
      <a class="button main" href="${rules}">${h(t('guest.done.current'))}</a><details><summary>Read your recorded answers</summary>${quiz.questions.map(q=>`<article><h2>${h(q.prompt)}</h2><p>Right answers in the version you answered:</p><ul>${q.options.filter(o=>q.correctOptionIds.includes(o.id)).map(o=>`<li>${h(o.text)}</li>`).join('')}</ul></article>`).join('')}</details>`);
  }

  const results = new Map(attempt.result!.questions.map(r => [r.questionId, r]));
  const missed = quiz.questions.filter(q => needsCorrection(results.get(q.id)!));
  const known = quiz.questions.filter(q => !missed.includes(q));
  const weight = (q: Question) => quiz.weights[quiz.questions.indexOf(q)];
  const costliest = (a: Question, c: Question) => weight(c) - weight(a);
  const before = [...missed.toSorted(costliest), ...known.toSorted(costliest)].filter(q => q.beforeArrival);
  const later = missed.filter(q => !q.beforeArrival);
  const learned = known.filter(q => !q.beforeArrival);
  const section = (q: Question) => {
    const result = results.get(q.id)!;
    const correct = q.options.filter(o => q.correctOptionIds.includes(o.id));
    const wrong = q.options.filter(o => result.wrongOptionIds.includes(o.id));
    const isKnown = known.includes(q);
    const status = isKnown ? 'guest.done.correct' : result.unsure ? 'guest.done.unsure'
      : result.leftOpen ? 'guest.done.skipped' : result.score > 0 ? (result.wrongOptionIds.length ? 'guest.done.mixed' : 'guest.done.incomplete') : 'guest.done.review';
    const evidence = ruleEvidence(q,result);
    return `<article class="answer">
      <p class="status ${isKnown ? 'known' : 'review'}">${h(t(status))}</p>
      <h3>${h(q.beforeArrival ? q.condition : q.prompt)}</h3>
      ${evidence.map(quote).join('')}
      <details><summary>${h(t('guest.done.details'))}</summary>
        ${q.beforeArrival ? `<p>${h(q.prompt)}</p>` : ''}
        <ul class="picks">
          ${wrong.map(o => `<li class="off"><strong>${h(t('guest.opt.wrong.picked'))}</strong>${h(o.text)}</li>`).join('')}
          ${correct.map(o => `<li><strong>${h(t(result.missedOptionIds.includes(o.id) ? (correct.length === 1 ? 'guest.opt.right.missed' : 'guest.opt.right.multiple') : 'guest.opt.right.picked'))}</strong>${h(o.text)}</li>`).join('')}
        </ul>
      </details></article>`;
  };
  const next = `<p class="contact">${h(t('guest.done.next', {desk:b.desk}))}${b.contactLine ? ` ${h(b.contactLine)}` : ''}</p>${b.deskContact ? `<a class="button" href="${h(b.deskContact)}">${h(t('guest.done.call', {desk:b.desk}))}</a>` : ''}`;
  return layout('Your answers', `${header}
    ${!missed.length ? `<p>${h(t('guest.done.allright'))}</p>` : ''}
    ${before.length ? `<section class="section before"><h2>${h(t('guest.done.before'))}</h2>
      ${next}${before.map(section).join('')}</section>` : ''}
    ${later.length ? `<section class="section"><h2>${h(t('guest.done.know'))}</h2>${later.map(section).join('')}</section>` : ''}
    ${learned.length ? `<details><summary>${h(t('guest.done.right',{r:learned.length}))}</summary>${learned.map(section).join('')}</details>` : ''}
    <a class="rules-link" href="${rules}">${h(t('guest.done.rules'))}</a>${reopen}`);
}

export function errorPage(message: string, back = '/') {
  return layout('Please try again', `<h1>That did not finish</h1><p class="notice failed" role="alert">${h(message)}</p><a class="rules-link" href="${h(back)}">Go back and reload</a>`);
}

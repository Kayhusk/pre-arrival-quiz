import { subjectImage } from './subjects.ts';
import { config, getBuilding, type Building } from './config.ts';
import { normalizeQuote } from './quizzes.ts';
import { t } from './text.ts';
import { ruleEvidence, needsCorrection, onPage, inReadingOrder } from './evidence.ts';
import { renderRules, partsNotTold } from './rules-page.ts';
import { isOpen } from './model.ts';
import type { Arrival, Attempt, Question, Quiz } from './model.ts';
import { addDays, arrivalDay, dayInZone, readAt, shortDay } from './dates.ts';

export const h = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const clean = (value: string) => h(normalizeQuote(value));
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const quote = (value: string) => `<blockquote class="rule">&ldquo;${clean(value)}&rdquo;</blockquote>`;
const root = (token: string, id: string) => `/guest/${encodeURIComponent(token)}/attempts/${encodeURIComponent(id)}`;
const privacy = (desk: string, key: 'privacy'|'privacy.start' = 'privacy') => `<details><summary>How your answers are used</summary><p>${h(t(key,{desk:sentenceStart(desk)}))}</p></details>`;

function layout(title: string, content: string, page: 'guest' | 'directory' | 'booking' = 'guest') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head><body><main class="${page}">${content}<footer class="foot">${h(t('demo.note'))}</footer></main></body></html>`;
}

function houseArt(b: Building) {
  return `<img class="scene" src="/${h(b.art || 'street.svg')}" width="480" height="188" alt="">`;
}

function staffLinks(b: Building) {
  return `<a href="/desk?building=${h(b.id)}" aria-label="Front desk at ${h(b.name)}">Front desk</a>
    <a href="/manager?building=${h(b.id)}" aria-label="Manager at ${h(b.name)}">Manager</a>`;
}

export function home() {
  return layout('House rules quiz', `
    <header>
      <h1>House rules <em>quiz</em></h1>
      <p>${h(t('home.ai'))}</p>
      <p>${h(t('home.text'))}</p>
    </header>
    <div class="choices">${config.buildings.map(b => `
      <section class="place">
        ${houseArt(b)}
        <h2 id="name-${h(b.id)}">${h(b.name)}</h2>
        <nav aria-labelledby="name-${h(b.id)}">
          <a class="button main" href="/buildings/${h(b.id)}" aria-label="Guest at ${h(b.name)}">Guest <span aria-hidden="true">→</span></a>
          ${staffLinks(b)}
          <a href="/manager?building=${h(b.id)}#quiz-making" aria-label="${h(t('home.make'))} for ${h(b.name)}">${h(t('home.make'))}</a>
        </nav>
      </section>`).join('')}
    </div>`, 'directory');
}

/** `problem` says what was wrong with the form that was just sent. */
export function registration(buildingId: string, now = new Date(), problem = '') {
  const b = getBuilding(buildingId), today = dayInZone(b.timeZone, now), last = addDays(today, config.arrivalWindowDays);
  const notice = problem === 'date' ? t('try.problem.date', { day: arrivalDay(last, today) }) : problem === 'name' ? t('try.problem.name') : '';
  return layout(`Guest · ${b.name}`, `
    <nav aria-label="Pages"><a href="/"><span aria-hidden="true">←</span> Buildings</a><span aria-current="page">Guest</span></nav>
    <section class="place">
      ${houseArt(b)}
      <div class="booking-body">
        <h1>${h(b.name)}</h1>
        <p>${h(t('try.text', {desk:b.desk}))}</p>
        <form method="post" action="/arrivals">
          ${hidden('buildingId', b.id)}${notice ? `<p class="notice" role="alert">${h(notice)}</p>` : ''}
          <label for="name">Made-up name</label>
          <input class="field" id="name" name="guestName" maxlength="${config.guestNameLimit}" required autocomplete="off">
          <label for="date">Arrival date</label>
          <input class="field" id="date" type="date" name="arrivalDate" min="${today}" max="${last}" aria-describedby="days" required>
          <p class="quiet small" id="days">${h(t('try.days', { day: arrivalDay(last, today) }))}</p>
          <button class="main">Open guest page <span aria-hidden="true">→</span></button>
        </form>
      </div>
    </section>
    <nav aria-label="Staff at ${h(b.name)}">${staffLinks(b)}</nav>`, 'booking');
}

export function rulesPage(buildingId: string, source: string, back: string, cachedAt: string|null=null) {
  return layout(getBuilding(buildingId).name,`<p><a class="rules-link" href="${h(back)}">Back to your page</a></p>${cachedAt?`<p class="notice">${h(t('rules.unread', { date: readAt(cachedAt, getBuilding(buildingId).timeZone) }))}</p>`:''}<article class="house-rules">${renderRules(source)}</article><p><a class="rules-link" href="${h(back)}">Back to your page</a></p>`);
}
function sentenceStart(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function start(arrival: Arrival, quiz: Quiz, attempt: Attempt | null, now = new Date(), rulesText = quiz.rulesText) {
  const b = getBuilding(arrival.buildingId), today=dayInZone(b.timeZone, now);
  const whom=arrival.arrivalDate<today?t('guest.start.for.past',{name:arrival.guestName}):t('guest.start.for',{name:arrival.guestName,day:arrivalDay(arrival.arrivalDate,today)});
  return layout(b.name, `
    <div class="house" aria-hidden="true"><img src="/${h(b.art || 'street.svg')}" alt="" width="480" height="188"></div>
    <h1>${h(t('guest.start.title'))} <em>${h(b.name)}</em></h1>
    <p class="rule">${h(whom)}${b.intro && onPage(rulesText)(b.intro) ? `<br>${clean(b.intro)}` : ''}</p>
    <p>${h(t('guest.start.what', { n: quiz.questions.length, desk: b.desk }))}</p>
    <p>${h(t('guest.start.unsure'))}</p>
    <form method="post" action="/guest/${h(arrival.token)}/start">
      <button class="main">${h(t(attempt ? 'guest.start.resume' : 'guest.start.button'))}</button>
    </form>
    <p class="quiet small">${h(t('guest.start.who', {desk: sentenceStart(b.desk)}))}</p>
    ${privacy(b.desk,'privacy.start')}`);
}

/** For somebody who can't start: the page has changed since the questions were checked, or there are none yet. */
export function waitingPage(arrival: Arrival, reason: string, now = new Date()) {
  const b = getBuilding(arrival.buildingId), today = dayInZone(b.timeZone, now);
  const whom = arrival.arrivalDate < today ? t('guest.start.for.past', { name: arrival.guestName }) : t('guest.start.for', { name: arrival.guestName, day: arrivalDay(arrival.arrivalDate, today) });
  return layout(b.name, `
    <div class="house" aria-hidden="true"><img src="/${h(b.art || 'street.svg')}" alt="" width="480" height="188"></div>
    <h1>${h(t('guest.start.title'))} <em>${h(b.name)}</em></h1>
    <p class="rule">${h(whom)}</p>
    <p>${h(t(reason === 'rules_changed' ? 'guest.wait.changed' : 'guest.wait.none'))}</p>
    <a class="button main" href="/rules/${h(b.id)}?guest=${encodeURIComponent(arrival.token)}">${h(t('guest.done.rules'))}</a>
    <p class="quiet small">${h(t('guest.wait.reply'))}</p>`);
}

export function questionPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, index: number, { elsewhere = false, onlyOpen = false } = {}) {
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
    ${elsewhere ? `<p class="notice" role="status">${h(t('guest.q.elsewhere'))}</p>` : ''}
    <form method="post" action="${path}/answer">
      ${hidden('revision', attempt.revision)}${hidden('questionId', question.id)}${hidden('index', index)}${onlyOpen ? hidden('open', '1') : ''}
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

/** The page before sending: what is still open, or that nothing is. */
export function checkPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, elsewhere=false) {
  const open = quiz.questions.filter(q => isOpen(attempt, q.id)), first = quiz.questions.indexOf(open[0]);
  const b = getBuilding(arrival.buildingId), path = root(arrival.token, attempt.id);
  const title = !open.length ? t('guest.open.title.none') : open.length === 1 ? t('guest.open.title.one') : t('guest.open.title.many', {m:open.length});
  return layout('Before sending', `
    <h1>${h(title)}</h1>
    ${elsewhere?`<p role="status">${h(t('guest.open.changed'))}</p>`:''}
    ${open.length ? `<ul class="open-list">${open.map(q => `<li>${h(q.prompt)}</li>`).join('')}</ul>
    <p>${h(t('guest.open.text', {desk:sentenceStart(b.desk)}))}</p>` : ''}
    <a class="button" href="${path}?q=${open.length ? `${first}&amp;open=1` : 0}">${h(t(!open.length ? 'guest.open.again' : open.length === 1 ? 'guest.open.answer' : 'guest.open.answer.many'))}</a>
    ${privacy(b.desk)}
    <form method="post" action="${path}/submit">
      ${hidden('revision', attempt.revision)}${hidden('confirmUnanswered', '1')}
      <button class="main">${h(t('guest.open.send'))}</button>
    </form>
    <p class="quiet small">${h(t('guest.q.sendnote'))}</p>`);
}

export function resultPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, current: Pick<Quiz,'rulesText'>, late = false, now = new Date()) {
  const b = getBuilding(arrival.buildingId), today = dayInZone(b.timeZone, now);
  const rules = `/rules/${h(b.id)}?guest=${encodeURIComponent(arrival.token)}`;
  const title = h(t('guest.done.title', {name:arrival.guestName}));
  const when = attempt.submittedAt && new Intl.DateTimeFormat('en-US', {
    timeZone:b.timeZone, year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'
  }).format(new Date(attempt.submittedAt));
  const header = `<h1>${title}</h1>${when ? `<p class="quiet small">${h(t('guest.done.sent',{desk:sentenceStart(b.desk), date:when}))}</p>` : ''}${late ? `<p class="notice" role="status">${h(t('guest.done.late'))}</p>` : ''}`;
  const reopen = `<p class="quiet small">${h(t('guest.done.reopen'))}</p>`;
  const changed = current.rulesText !== quiz.rulesText, stands = onPage(current.rulesText);
  const results = new Map(attempt.result!.questions.map(r => [r.questionId, r]));
  const missed = quiz.questions.filter(q => needsCorrection(results.get(q.id)!));
  const known = quiz.questions.filter(q => !missed.includes(q));
  const before = [missed, known].flatMap(list => inReadingOrder(quiz, list.filter(q => q.beforeArrival)));
  const later = missed.filter(q => !q.beforeArrival);
  const learned = known.filter(q => !q.beforeArrival);
  const section = (q: Question) => {
    const result = results.get(q.id)!;
    const correct = q.options.filter(o => q.correctOptionIds.includes(o.id));
    const wrong = q.options.filter(o => result.wrongOptionIds.includes(o.id));
    const isKnown = known.includes(q);
    const status = isKnown ? 'guest.done.correct' : result.unsure ? 'guest.done.unsure'
      : result.leftOpen ? 'guest.done.skipped' : result.score > 0 ? (result.wrongOptionIds.length ? 'guest.done.mixed' : 'guest.done.incomplete') : 'guest.done.review';
    const evidence = ruleEvidence(q,result), gone = evidence.some(e => !stands(e));
    const partly = status === 'guest.done.incomplete', more = q.options.filter(o => result.missedOptionIds.includes(o.id)).map(o => o.text).join(', ');
    return `<article class="answer">
      <p class="status ${isKnown ? 'known' : partly ? 'partly' : 'review'}">${h(t(status, { option: more }))}</p>
      <h3>${h(q.beforeArrival ? q.condition : q.prompt)}</h3>
      ${evidence.filter(stands).map(quote).join('')}
      ${gone ? `<p>${h(t(evidence.some(stands) ? 'guest.rule.part' : 'guest.rule.gone'))} <a href="${rules}">${h(t('guest.done.current'))}</a></p>` : ''}
      <details><summary>${h(t(gone ? 'guest.rule.then' : 'guest.done.details'))}</summary>
        ${gone ? evidence.map(quote).join('') : ''}
        ${q.beforeArrival ? `<p>${h(q.prompt)}</p>` : ''}
        <ul class="picks">
          ${wrong.map(o => `<li class="off"><strong>${h(t('guest.opt.wrong.picked'))}</strong>${h(o.text)}</li>`).join('')}
          ${correct.map(o => `<li><strong>${h(t(result.missedOptionIds.includes(o.id) ? (correct.length === 1 ? 'guest.opt.right.missed' : 'guest.opt.right.multiple') : 'guest.opt.right.picked'))}</strong>${h(o.text)}</li>`).join('')}
        </ul>
      </details></article>`;
  };
  const by = arrival.arrivalDate > today ? t('guest.done.by', { day: shortDay(arrival.arrivalDate, today) }) : t('guest.done.by.today');
  const everyone = before.filter(q => q.everyone), perhaps = before.filter(q => !q.everyone);
  const next = `<p class="contact">${h([t('guest.done.next', {desk:b.desk, by}), b.deskContact ? '' : t('guest.done.reply')].filter(Boolean).join(' '))}</p>${b.deskContact ? `<a class="button" href="${h(b.deskContact)}">${h(t('guest.done.call', {desk:b.desk}))}</a>` : ''}`, none = `<p>${h(t('guest.done.none', {desk:sentenceStart(b.desk)}))}</p>`;
  // The page never promises more than it told: every heading with a rule that doesn't stand above is named.
  const parts = partsNotTold(current.rulesText, quiz.questions.flatMap(q => [...(q.contextQuotes ?? []), ...q.quotes]));
  const links = (label: 'guest.done.unasked.all' | 'guest.done.unasked.some', list: typeof parts) => {
    const items = `<ul class="parts">${list.map(p => `<li><a href="${rules}#${p.id}">${h(p.title)}</a></li>`).join('')}</ul>`;
    return !list.length ? '' : list.length > config.partsShown ? `<details><summary>${h(t(label))} ${h(t('guest.done.unasked.many', { x: list.length }))}</summary>${items}</details>` : `<p>${h(t(label))}</p>${items}`;
  };
  const unasked = `<section class="section"><h2>${h(t('guest.done.unasked'))}</h2><p>${h(t('guest.done.unasked.text', { n: quiz.questions.length, desk: b.desk }))}</p>
      ${links('guest.done.unasked.all', parts.filter(p => !p.some))}${links('guest.done.unasked.some', parts.filter(p => p.some))}
      <a class="rules-link" href="${rules}">${h(t('guest.done.rules'))}</a></section>`;
  const news = changed ? `<p class="notice">${h(t(quiz.questions.some(q => ruleEvidence(q, results.get(q.id)!).some(e => !stands(e))) ? 'guest.changed.some' : 'guest.changed'))}</p>` : '';
  return layout('Your answers', `${header}${news}
    ${!missed.length ? `<p>${h(t('guest.done.allright'))}</p>` : ''}
    ${before.length ? `<section class="section before"><h2>${h(t('guest.done.before'))}</h2>
      ${everyone.length ? `<p class="contact">${h(t('guest.done.everyone'))}</p>${everyone.map(section).join('')}` : ''}
      ${perhaps.length ? `${next}${perhaps.map(section).join('')}${none}` : ''}</section>` : ''}
    ${unasked}
    ${later.length ? `<section class="section"><h2>${h(t('guest.done.know'))}</h2>${later.map(section).join('')}</section>` : ''}
    ${learned.length ? `<details><summary>${h(t(learned.length < known.length ? 'guest.done.right.other' : 'guest.done.right',{r:learned.length}))}</summary>${learned.map(section).join('')}</details>` : ''}
    ${reopen}`);
}

export function errorPage(message: string, back = '/') {
  return layout('Please try again', `<h1>That did not finish</h1><p class="notice failed" role="alert">${h(message)}</p><a class="rules-link" href="${h(back)}">Go back and reload</a>`);
}

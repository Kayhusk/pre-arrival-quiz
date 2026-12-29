import {config, getBuilding} from './config.ts';
import {t} from './text.ts';
import {h} from './views.ts';
import {subjectImage, subjectName} from './subjects.ts';
import {ruleEvidence} from './evidence.ts';
import {readAt} from './dates.ts';
import type {DeskRow, Issue} from './model.ts';
import {rule, hidden, unique, clock, staffPage} from './staff-common.ts';
/** Shared source evidence, including the context needed to act before arrival. */
const corrections = ({ question, result }: Issue) => ruleEvidence(question, result);

/** What this guest believed or left out, in the option's own words. */
const belief = ({ question, result, knew }: Issue) => {
  const texts = (ids: string[]) => ids.map(id => `“${question.options.find(o => o.id === id)!.text}”`).join(', ');
  return knew ? t('desk.knew') : result.unsure ? t('desk.unsure') : result.leftOpen ? t('desk.open')
    : result.wrongOptionIds.length ? t('desk.picked', { options: texts(result.wrongOptionIds) }) : t('desk.missed', { options: texts(result.missedOptionIds) });
};
/** One rule: its drawing, what it is about, what the guest believed, what the house says. What the guest was told and the page no longer says stands apart. */
const ruleCard = (issue: Issue, title: string) => `<li>${subjectImage(issue.question, 36)}<div><h4>${h(title)}</h4><p class="belief${issue.knew ? ' knew' : ''}">${h(belief(issue))}</p>${corrections(issue).filter(q => !issue.gone.includes(q)).map(rule).join('')}${issue.gone.length ? `<div class="gone"><p>${h(t('desk.gone'))}</p>${issue.gone.map(rule).join('')}</div>` : ''}</div></li>`;

type Just = { guest: string; did: string };
/** `just` names the guest somebody has just pressed a button for: the page opens there and says what happened. */
export function deskPage(buildingId: string, allRows: DeskRow[], origin: string, now = new Date(), just: Just = { guest: '', did: '' }) {
  const b = getBuilding(buildingId), when = clock(b.timeZone, now);
  const recent = allRows.filter(r => r.arrival.arrivalDate >= when.since), rows = recent.filter(r => r.arrival.arrivalDate >= when.today);
  const isPast = (r: DeskRow) => r.arrival.arrivalDate < when.today;
  const settles = (r: DeskRow) => r.state === 'settle' && !r.actions.settledAt;
  const isOpen = (r: DeskRow) => (settles(r) || r.state === 'none') && !r.actions.messageSentAt;
  /** The order within a day: to contact, told something that has changed, waiting for an answer, no quiz, nothing to do. */
  const rank = (r: DeskRow) => settles(r) ? (r.actions.messageSentAt ? 2 : r.settleIssues.every(i => i.knew) ? 1 : 0) : r.state === 'none' ? 3 : r.state === 'mention' ? 4 : 5;

  const button = (row: DeskRow, state: string, label: string, style = '') => `<button${style && ` class="${style}"`} name="state" value="${state}" aria-label="${h(`${label}, ${row.arrival.guestName}`)}">${h(label)}</button>`;
  const form = (row: DeskRow, buttons: string) => `<form method="post" action="/desk/actions">${hidden('revision',row.actions.revision)}${hidden('buildingId', b.id)}${hidden('arrivalId', row.arrival.id)}${hidden('attemptId', row.attempt?.submittedAt ? row.attempt.id : '')}${buttons}</form>`;
  const copy = (row: DeskRow, label: string, style = '') => `<button type="button"${style && ` class="${style}"`} data-copy="m-${h(row.arrival.id)}" aria-label="${h(`${label}, ${row.arrival.guestName}`)}" hidden>${h(label)}</button>`;
  /** The whole message is visible: the field grows with its text, and where a browser can't do that, the rows are estimated for a phone. */
  const message = (row: DeskRow) => {
    if (!row.message) return '';
    const text = row.message.replaceAll('/guest/', `${origin}/guest/`).replaceAll('/rules/', `${origin}/rules/`);
    const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / config.messageLineLength)), 1);
    return `<details><summary>${h(t('desk.show'))}</summary><textarea class="field message" id="m-${h(row.arrival.id)}" rows="${lines}" readonly aria-label="Message to ${h(row.arrival.guestName)}">${h(text)}</textarea></details>`;
  };
  /** Rules without an action, in one fold: their topics on the outside, the rules inside. */
  const fold = (issues: Issue[], label: 'desk.more' | 'desk.info' | 'desk.since') => issues.length ? `<details><summary>${h(t(label, { topics: unique(issues.map(i => subjectName(i.question))).join(', ') }))}</summary><ul class="cases">${issues.map(i => ruleCard(i, subjectName(i.question))).join('')}</ul></details>` : '';
  const more = (issues: Issue[], label: 'desk.more' | 'desk.info') => fold(issues.filter(i => !i.gone.length), label) + fold(issues.filter(i => i.gone.length), 'desk.since');
  const score = (row: DeskRow) => row.attempt?.result ? `<details><summary>${h(t('desk.details'))}</summary><p>${h(t('desk.det.score', { s: row.attempt.result.finalScore.toFixed(1), r: row.attempt.result.questions.length - row.issues.filter(i => !i.knew).length, n: row.attempt.result.questions.length }))} ${h(t('desk.det.sent', { date: when.full(row.attempt.submittedAt!) }))}</p></details>` : '';
  const did = ({ arrival, actions }: DeskRow) => {
    if (arrival.id !== just.guest) return '';
    const still = { sent: !!actions.messageSentAt && !actions.settledAt, settled: !!actions.settledAt, undo: true, changed: true };
    const words = { sent: t('desk.did.sent'), settled: t('desk.did.settled'), undo: t('desk.did.undo'), changed: t('desk.did.changed') };
    const key = just.did as keyof typeof still;
    return Object.hasOwn(still, key) && still[key] ? `<p class="did" tabindex="-1">${h(words[key])}</p>` : '';
  };
  const holds = (list: DeskRow[]) => list.some(r => did(r)) ? ' open' : '';
  const line = (row: DeskRow, kind: string, state: string, does: string, cases: string, extra: string) => `<li class="arrival ${kind}" id="arrival-${h(row.arrival.id)}">${did(row)}<div class="who"><h3>${h(row.arrival.guestName)}</h3><p>${state}</p></div>${does ? `<div class="do">${does}</div>` : ''}${cases ? `<ul class="cases">${cases}</ul>` : ''}${extra ? `<div class="extra">${extra}</div>` : ''}</li>`;

  const show = (row: DeskRow) => {
    const { messageSentAt: sent, settledAt: settled } = row.actions, undo = button(row, 'undo', t('desk.undo'), 'plain');
    if (settles(row)) return line(row, 'card',
      (sent ? h(t('desk.sentby', { time: when.time(sent) })) : `<strong>${h(t(isPast(row) ? 'desk.state.past' : 'desk.state.settle'))}</strong>`) + (row.message ? (row.settleIssues.some(i => i.gone.length) ? `<br>${h(t('desk.partmessage'))}` : '') : `<br>${h(t('desk.nomessage'))}`),
      sent ? form(row, button(row, 'settled', t('desk.settle'), 'main') + undo) : (row.message ? copy(row, t('desk.copy'), 'main') : '') + form(row, button(row, 'sent', t('desk.sent')) + button(row, 'settled', t('desk.settle'))),
      row.settleIssues.map(i => ruleCard(i, i.question.condition)).join(''),
      message(row) + more(row.informationIssues, 'desk.more') + score(row));
    if (row.state === 'none') {
      const rulesOnly = row.arrival.arrivalDate <= when.today || (row.quizPaused && !row.attempt);
      return line(row, 'line', `<strong>${h(t(row.attempt ? 'desk.started' : 'desk.state.none'))}</strong> ${h(sent ? t('desk.sentby.none', { time: when.time(sent) }) : t(rulesOnly ? 'desk.none.today' : 'desk.none.before'))}`,
        sent ? form(row, undo) : copy(row, t(rulesOnly ? 'desk.copy.rules' : 'desk.copy.link')) + form(row, button(row, 'sent', t('desk.sent'))), '', message(row));
    }
    if (settled) return line(row, 'line', h(t('desk.settledby', { time: when.time(settled) })), form(row, undo),
      row.settleIssues.map(i => ruleCard(i, i.question.condition)).join(''), message(row) + more(row.informationIssues, 'desk.more') + score(row));
    if (row.state === 'mention') return line(row, 'line', h(t(row.informationIssues.some(i => i.gone.length) ? 'desk.state.since' : 'desk.state.info')), '', '', more(row.informationIssues, 'desk.info') + score(row));
    return line(row, 'line', h(t('desk.state.ok')), '', '', score(row));
  };

  const day = (date: string) => {
    const here = recent.filter(r => r.arrival.arrivalDate === date).sort((a, c) => rank(a) - rank(c)), name = when.day(date), full = when.date(date);
    const active = here.filter(r => rank(r) < 5), done = here.filter(r => rank(r) === 5);
    return `<section class="day"><h2>${h(name)}${name === full ? '' : ` <span>${h(full)}</span>`}</h2>${active.length ? `<ul>${active.map(show).join('')}</ul>` : ''}${done.length ? `<details class="nothing"${holds(done)}><summary>${h(t('desk.nothing', { x: done.length }))}</summary><ul>${done.map(show).join('')}</ul></details>` : ''}</section>`;
  };
  const dates = unique(rows.map(r => r.arrival.arrivalDate)).sort();
  const soon = dates.filter(d => d <= when.soon), later = dates.filter(d => d > when.soon);
  // Somebody who was due yesterday may still be on the way. Whoever came before that stands in a closed group.
  const pastDates = unique(recent.filter(isPast).map(r => r.arrival.arrivalDate)).sort().reverse(), earlier = pastDates.filter(d => d !== when.yesterday);
  const near = rows.filter(r => r.arrival.arrivalDate <= when.soon), far = rows.filter(r => r.arrival.arrivalDate > when.soon);
  const contact = near.filter(r => settles(r) && isOpen(r)).length, waiting = near.filter(r => settles(r) && !isOpen(r)).length, remind = near.filter(r => r.state === 'none' && isOpen(r)).length, farOpen = far.filter(isOpen).length, still = recent.filter(r => r.arrival.arrivalDate === when.yesterday && settles(r)).length;
  const summary = [contact && t('desk.sum.contact', { a: contact }), waiting && t('desk.sum.waiting', { w: waiting }), still && t('desk.sum.past', { y: still }), remind && t('desk.sum.none', { n: remind }), farOpen && t('desk.sum.later', { l: farOpen })].filter(Boolean).join(', ') || t('desk.sum.clear');
  const link = `<a href="/rules/${h(b.id)}">${h(t('desk.rules'))}</a>`, told = recent.filter(r => r.issues.some(i => i.gone.length)).length;
  const unread = recent.find(r => r.rules.unreadSince)?.rules, changed = recent.some(r => r.rules.changed), paused = recent.some(r => r.quizPaused && r.quiz), none = recent.some(r => r.quizPaused && !r.quiz);
  const notices = [
    unread && t('desk.unread', { since: readAt(unread.unreadSince!, b.timeZone), read: readAt(unread.readAt!, b.timeZone) }),
    (changed || paused) && [told === 1 ? t('desk.changed.one') : told ? t('desk.changed.some', { c: told }) : t(changed ? 'desk.changed.none' : 'desk.changed'), paused && t('desk.paused')].filter(Boolean).join(' '),
    none && t('desk.noquiz'),
  ].filter(Boolean).map((text, i, all) => `<p class="notice">${h(text)}${i === all.length - 1 ? ` ${link}` : ''}</p>`).join('');
  return staffPage(b.id, 'desk', t('desk.title', { building: b.name }), rows.length || still ? summary : t('desk.empty'),
    `${notices}${contact + waiting ? `<p class="quiet hint">${h(t('desk.settle.means'))}</p>` : ''}${remind && b.arrivalNote ? `<p class="quiet hint">${h(t('desk.none.note'))} ${h(b.arrivalNote)}</p>` : ''}${rows.length && !soon.length ? `<p class="calm">${h(t('desk.soon.none', { d: config.soonDays }))}</p>` : ''}${soon.filter(d => d === when.today).map(day).join('')}${pastDates.includes(when.yesterday) ? day(when.yesterday) : ''}${soon.filter(d => d > when.today).map(day).join('')}${later.length ? `<details class="later"${holds(far)}><summary>${h(t('desk.later', { d: config.soonDays, l: far.length }))}</summary>${later.map(day).join('')}</details>` : ''}${earlier.length ? `<details class="later"${holds(recent.filter(r => earlier.includes(r.arrival.arrivalDate)))}><summary>${h(t('desk.earlier', { d: config.pastDays, n: recent.filter(r => earlier.includes(r.arrival.arrivalDate)).length }))}</summary>${earlier.map(day).join('')}</details>` : ''}<p id="copy-status" role="status"></p><p class="quiet small">${h(t('desk.zone', { building: b.name, zone: when.zone }))}</p>`);
}

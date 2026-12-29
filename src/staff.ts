import { config, getBuilding } from './config.ts';
import { normalizeQuote } from './quizzes.ts';
import { t } from './text.ts';
import { h } from './views.ts';
import { subjectImage, subjectName } from './subjects.ts';
import { ruleEvidence } from './evidence.ts';
import { dayInZone, addDays, shortDay } from './dates.ts';
import type { DeskRow, Issue } from './model.ts';
import type { Store } from './store.ts';

const rule = (text: string) => `<blockquote class="says">&ldquo;${h(normalizeQuote(text))}&rdquo;</blockquote>`;
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const unique = (items: string[]) => [...new Set(items)];
/** Shared source evidence, including the context needed to act before arrival. */
const corrections = ({ question, result }: Issue) => ruleEvidence(question, result);

/** What this guest believed or left out, in the option's own words. */
const belief = ({ question, result }: Issue) => {
  const texts = (ids: string[]) => ids.map(id => `“${question.options.find(o => o.id === id)!.text}”`).join(', ');
  return result.unsure ? t('desk.unsure') : result.leftOpen ? t('desk.open')
    : result.wrongOptionIds.length ? t('desk.picked', { options: texts(result.wrongOptionIds) }) : t('desk.missed', { options: texts(result.missedOptionIds) });
};
/** One rule: its drawing, what it is about, what the guest believed, what the house says. */
const ruleCard = (issue: Issue, title: string) => `<li>${subjectImage(issue.question, 36)}<div><h4>${h(title)}</h4><p class="belief">${h(belief(issue))}</p>${corrections(issue).map(rule).join('')}</div></li>`;

function clock(timeZone: string, now: Date) {
  const today = dayInZone(timeZone, now);
  const inDays = (n: number) => addDays(today,n);
  const tomorrow = inDays(1);
  const short = (day: string) => shortDay(day, today);
  return {
    today, soon: inDays(config.soonDays),
    date: short,
    day: (day: string) => day === today ? t('desk.day.today') : day === tomorrow ? t('desk.day.tomorrow') : short(day),
    time: (value: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(value)),
    full: (value: string) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)),
    zone: new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' }).formatToParts(now).find(p => p.type === 'timeZoneName')!.value,
  };
}

function staffPage(buildingId: string, page: 'desk' | 'manager', title: string, summary: string, content: string) {
  const link = (href: string, label: string, here = false) => here ? `<span aria-current="page">${h(label)}</span>` : `<a href="${h(href)}">${h(label)}</a>`;
  const pages = link('/', 'Buildings') + link(`/buildings/${buildingId}`, 'Guest') + link(`/desk?building=${buildingId}`, 'Front desk', page === 'desk') + link(`/manager?building=${buildingId}`, 'Manager', page === 'manager');
  const buildings = config.buildings.map(b => link(`/${page}?building=${b.id}`, b.name, b.id === buildingId)).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/staff.css"><script src="/app.js" defer></script></head><body class="staff-page"><a class="skip" href="#content">Go to the list</a><header class="band"><div><nav aria-label="Pages">${pages}</nav><nav aria-label="Buildings">${buildings}</nav><h1>${h(title)}</h1><p class="sum">${h(summary)}</p></div></header><main class="staff" id="content">${content}<footer class="foot">${h(t('demo.note'))}</footer></main></body></html>`;
}

type Just = { guest: string; did: string };
/** `just` names the guest somebody has just pressed a button for: the page opens there and says what happened. */
export function deskPage(buildingId: string, allRows: DeskRow[], origin: string, now = new Date(), just: Just = { guest: '', did: '' }) {
  const b = getBuilding(buildingId), when = clock(b.timeZone, now);
  const rows = allRows.filter(r => r.arrival.arrivalDate >= when.today);
  const settles = (r: DeskRow) => !r.rulesNotice && r.state === 'settle' && !r.actions.settledAt;
  const isOpen = (r: DeskRow) => (settles(r) || (!r.rulesNotice && r.state === 'none')) && !r.actions.messageSentAt;
  /** The order within a day: to contact, waiting for an answer, rules changed, no quiz, nothing to do. */
  const rank = (r: DeskRow) => settles(r) ? (r.actions.messageSentAt ? 1 : 0) : r.rulesNotice ? 2 : r.state === 'none' ? 3 : r.state === 'mention' ? 4 : 5;

  const button = (row: DeskRow, state: string, label: string, style = '') => `<button${style && ` class="${style}"`} name="state" value="${state}" aria-label="${h(`${label}, ${row.arrival.guestName}`)}">${h(label)}</button>`;
  const form = (row: DeskRow, buttons: string) => `<form method="post" action="/desk/actions">${hidden('revision',row.actions.revision)}${hidden('buildingId', b.id)}${hidden('arrivalId', row.arrival.id)}${hidden('attemptId', row.attempt?.submittedAt ? row.attempt.id : '')}${buttons}</form>`;
  const copy = (row: DeskRow, label: string, style = '') => `<button type="button"${style && ` class="${style}"`} data-copy="m-${h(row.arrival.id)}" aria-label="${h(`${label}, ${row.arrival.guestName}`)}" hidden>${h(label)}</button>`;
  /** The whole message is visible: the field grows with its text, and where a browser can't do that, the rows are estimated for a phone. */
  const message = (row: DeskRow) => {
    const text = row.message.replaceAll('/guest/', `${origin}/guest/`).replaceAll('/rules/', `${origin}/rules/`);
    const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / config.messageLineLength)), 1);
    return `<details><summary>${h(t('desk.show'))}</summary><textarea class="field message" id="m-${h(row.arrival.id)}" rows="${lines}" readonly aria-label="Message to ${h(row.arrival.guestName)}">${h(text)}</textarea></details>`;
  };
  /** Rules without an action, in one fold: their topics on the outside, the rules inside. */
  const more = (issues: Issue[], label: 'desk.more' | 'desk.info') => issues.length ? `<details><summary>${h(t(label, { topics: unique(issues.map(i => subjectName(i.question))).join(', ') }))}</summary><ul class="cases">${issues.map(i => ruleCard(i, subjectName(i.question))).join('')}</ul></details>` : '';
  const score = (row: DeskRow) => row.attempt?.result ? `<details><summary>${h(t('desk.details'))}</summary><p>${h(t('desk.det.score', { s: row.attempt.result.finalScore.toFixed(1), r: row.attempt.result.questions.length - row.issues.length, n: row.attempt.result.questions.length }))} ${h(t('desk.det.sent', { date: when.full(row.attempt.submittedAt!) }))}</p></details>` : '';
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
      sent ? h(t('desk.sentby', { time: when.time(sent) })) : `<strong>${h(t('desk.state.settle'))}</strong>`,
      sent ? form(row, button(row, 'settled', t('desk.settle'), 'main') + undo) : copy(row, t('desk.copy'), 'main') + form(row, button(row, 'sent', t('desk.sent')) + button(row, 'settled', t('desk.settle'))),
      row.settleIssues.map(i => ruleCard(i, i.question.condition)).join(''),
      message(row) + more(row.informationIssues, 'desk.more') + score(row));
    if (row.rulesNotice) return line(row, 'line', h(t('desk.state.hold')), '', '', score(row));
    if (row.state === 'none') {
      const today = row.arrival.arrivalDate === when.today;
      return line(row, 'line', `<strong>${h(t(row.attempt ? 'desk.started' : 'desk.state.none'))}</strong> ${h(sent ? t('desk.sentby.none', { time: when.time(sent) }) : t(today ? 'desk.none.today' : 'desk.none.before'))}`,
        sent ? form(row, undo) : copy(row, t(today ? 'desk.copy.rules' : 'desk.copy.link')) + form(row, button(row, 'sent', t('desk.sent'))), '', message(row));
    }
    if (settled) return line(row, 'line', h(t('desk.settledby', { time: when.time(settled) })), form(row, undo),
      row.settleIssues.map(i => ruleCard(i, i.question.condition)).join(''), message(row) + more(row.informationIssues, 'desk.more') + score(row));
    if (row.state === 'mention') return line(row, 'line', h(t('desk.state.info')), '', '', more(row.informationIssues, 'desk.info') + score(row));
    return line(row, 'line', h(t('desk.state.ok')), '', '', score(row));
  };

  const day = (date: string) => {
    const here = rows.filter(r => r.arrival.arrivalDate === date).sort((a, c) => rank(a) - rank(c)), name = when.day(date), full = when.date(date);
    const active = here.filter(r => rank(r) < 5), done = here.filter(r => rank(r) === 5);
    return `<section class="day"><h2>${h(name)}${name === full ? '' : ` <span>${h(full)}</span>`}</h2>${active.length ? `<ul>${active.map(show).join('')}</ul>` : ''}${done.length ? `<details class="nothing"${holds(done)}><summary>${h(t('desk.nothing', { x: done.length }))}</summary><ul>${done.map(show).join('')}</ul></details>` : ''}</section>`;
  };
  const dates = unique(rows.map(r => r.arrival.arrivalDate)).sort();
  const soon = dates.filter(d => d <= when.soon), later = dates.filter(d => d > when.soon);
  const near = rows.filter(r => r.arrival.arrivalDate <= when.soon), far = rows.filter(r => r.arrival.arrivalDate > when.soon);
  const contact = near.filter(r => settles(r) && isOpen(r)).length, waiting = near.filter(r => settles(r) && !isOpen(r)).length, remind = near.filter(r => r.state === 'none' && isOpen(r)).length, farOpen = far.filter(isOpen).length, hold = rows.filter(r => r.rulesNotice).length;
  const summary = [hold && t('desk.sum.hold', { h: hold }), contact && t('desk.sum.contact', { a: contact }), waiting && t('desk.sum.waiting', { w: waiting }), remind && t('desk.sum.none', { n: remind }), farOpen && t('desk.sum.later', { l: farOpen })].filter(Boolean).join(', ') || t('desk.sum.clear');
  return staffPage(b.id, 'desk', t('desk.title', { building: b.name }), rows.length ? summary : t('desk.empty'),
    `${unique(rows.flatMap(r => r.rulesNotice ?? [])).map(notice => `<p class="notice">${h(notice)} <a href="/rules/${h(b.id)}">${h(t('desk.rules'))}</a></p>`).join('')}${contact + waiting ? `<p class="quiet hint">${h(t('desk.settle.means'))}</p>` : ''}${remind && b.arrivalNote ? `<p class="quiet hint">${h(t('desk.none.note'))} ${h(b.arrivalNote)}</p>` : ''}${rows.length && !soon.length ? `<p class="calm">${h(t('desk.soon.none', { d: config.soonDays }))}</p>` : ''}${soon.map(day).join('')}${later.length ? `<details class="later"${holds(far)}><summary>${h(t('desk.later', { d: config.soonDays, l: far.length }))}</summary>${later.map(day).join('')}</details>` : ''}<p id="copy-status" role="status"></p><p class="quiet small">${h(t('desk.zone', { building: b.name, zone: when.zone }))}</p>`);
}

export function managerPage(buildingId: string, report: Awaited<ReturnType<Store['manager']>>, now = new Date()) {
  const b = getBuilding(buildingId), when = clock(b.timeZone, now), few = report.firstAttempts < config.smallSampleSize;
  const rules = report.rules.filter(r => r.didntKnow), known = report.rules.filter(r => !r.didntKnow);
  type Row = typeof rules[number];
  /** One thin bar per rule: believed something wrong, didn't know, and the rest of the guests who were asked. The list below it says the same in words. */
  const bar = (r: Row) => {
    const gap = r.didntKnow - r.wrong, unit = 100 / r.shown, part = (kind: string, from: number, count: number) => count ? `<rect class="${kind}" x="${from * unit}%" width="${count * unit}%" height="8"/>` : '';
    return `<svg class="bar" height="8" aria-hidden="true"><rect class="all" width="100%" height="8"/>${part('wrong', 0, r.wrong)}${part('gap', r.wrong, gap)}${r.wrong && gap ? `<rect class="space" x="${r.wrong * unit}%" width="2" height="8"/>` : ''}</svg>`;
  };
  const split = (r: Row) => [
    [r.wrong, 'wrong', t('mgr.split.wrong', { w: r.wrong })], [r.incomplete, 'gap', t('mgr.split.incomplete', { n: r.incomplete })],
    [r.unsure, 'gap', r.unsure === 1 ? t('mgr.split.unsure.one') : t('mgr.split.unsure', { u: r.unsure })], [r.leftOpen, 'gap', t('mgr.split.open', { o: r.leftOpen })],
  ].filter(([count]) => count).map(([, kind, words]) => `<li class="${kind}">${h(words)}</li>`).join('');
  const row = (r: Row) => `<li>${subjectImage(r, 48)}<div class="about"><h2>${h(r.prompt)}</h2>${!few && r.didntKnow / r.shown >= config.flagShare ? `<p class="notice">${h(t('mgr.flag'))}</p>` : ''}${r.mostCommonWrongPick ? `<p class="belief">${h(t('mgr.pick', { option: r.mostCommonWrongPick }))}</p>` : ''}${r.quotes.map(rule).join('')}</div><div class="figures"><p class="count"><strong>${r.didntKnow}</strong> of ${r.shown} <span class="each">${h(t('mgr.each'))}</span></p>${bar(r)}<ul class="split">${split(r)}</ul></div></li>`;
  const guests = report.firstAttempts === 1 ? '1 guest' : `${report.firstAttempts} guests`;
  const advice = few ? `<p class="notice">${h(t('mgr.few', { g: guests, n: config.smallSampleSize }))}</p>`
    : `<section class="todo"><h2>${h(t('mgr.todo'))}</h2><ol><li>${h(t('mgr.todo.1'))}</li><li>${h(t('mgr.todo.2'))}</li><li>${h(t('mgr.todo.3'))}</li></ol></section>`;
  const from = report.firstDay ? when.date(report.firstDay) : '', to = report.lastDay ? when.date(report.lastDay) : '';
  return staffPage(b.id, 'manager', t('mgr.title', { building: b.name }), report.firstAttempts ? t('mgr.taken', { t: report.firstAttempts, a: report.totalArrivals }) : t('mgr.empty'),
    `${report.totalArrivals ? `<p class="quiet hint">${h(from === to ? t('mgr.counted.one', { from }) : t('mgr.counted', { from, to }))}</p>` : ''}${report.firstAttempts ? advice : ''}${rules.length ? `<section class="missed"><div class="heads"><span>${h(t('mgr.head.rule'))}</span><span>${h(t('mgr.head.count'))}</span></div><ul>${rules.map(row).join('')}</ul></section>` : ''}${known.length ? `<details class="nothing"><summary>${h(t('mgr.known', { x: known.length }))}</summary><ul class="known">${known.map(r => `<li>${subjectImage(r, 32)}<span>${h(r.prompt)} <span class="quiet">${h(t('mgr.known.count', { s: r.shown }))}</span></span></li>`).join('')}</ul></details>` : ''}<p class="quiet small">${h(t('mgr.recorded'))}</p>`);
}

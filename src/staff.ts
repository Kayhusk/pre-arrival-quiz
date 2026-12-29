import { config, getBuilding } from './config.ts';
import { normalizeQuote } from './quizzes.ts';
import { t } from './text.ts';
import { h } from './views.ts';
import { subjectImage } from './subjects.ts';
import type { DeskRow, Issue } from './model.ts';
import type { Store } from './store.ts';

const rule = (text: string) => `<blockquote class="says">&ldquo;${h(normalizeQuote(text))}&rdquo;</blockquote>`;
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${h(name)}" value="${h(value)}">`;
const unique = (items: string[]) => [...new Set(items)];

/** The sentences that correct this guest: one per wrong pick and per missed right option. */
const corrections = ({ question, result }: Issue) => {
  const ids = [...result.wrongOptionIds, ...result.missedOptionIds];
  return unique(question.options.filter(o => ids.includes(o.id)).map(o => o.quote));
};

/** A rule to act on: when it applies, then its sentences. The same as in the ready text and on the guest's result. */
const toSettle = ({ question }: Issue) => `<div class="case"><p>${h(question.condition)}:</p>${unique([...(question.contextQuotes ?? []), ...question.quotes]).map(rule).join('')}</div>`;

function clock(timeZone: string) {
  const iso = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const plain = (day: string) => new Date(`${day}T12:00:00Z`);
  const today = iso(new Date());
  const inDays = (n: number) => new Date(plain(today).getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const tomorrow = inDays(1);
  const short = (day: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(plain(day));
  return {
    today, soon: inDays(config.soonDays),
    day: (day: string) => day === today ? t('desk.day.today') : day === tomorrow ? t('desk.day.tomorrow') : short(day),
    arrives: (day: string) => day === today ? t('desk.arrives.today') : day === tomorrow ? t('desk.arrives.tomorrow') : t('desk.arrives.other', { date: short(day) }),
    time: (value: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(value)),
    full: (value: string) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)),
  };
}

function staffPage(buildingId: string, page: 'desk' | 'manager', title: string, summary: string, content: string) {
  const link = (href: string, label: string, here: boolean) => `<a href="${h(href)}"${here ? ' aria-current="page"' : ''}>${h(label)}</a>`;
  const buildings = config.buildings.map(b => link(`/${page}?building=${b.id}`, b.name, b.id === buildingId)).join('');
  const pages = link(`/desk?building=${buildingId}`, 'Front desk', page === 'desk') + link(`/manager?building=${buildingId}`, 'Manager', page === 'manager') + link(`/buildings/${buildingId}`, 'Guest', false);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/staff.css"><script src="/app.js" defer></script></head><body class="staff-page"><a class="skip" href="#content">Go to the list</a><header class="band"><div><nav aria-label="Pages">${pages}</nav><nav aria-label="Buildings">${buildings}</nav><h1>${h(title)}</h1><p class="sum">${h(summary)}</p></div></header><main class="staff" id="content">${content}<footer class="foot">${h(t('demo.note'))}</footer></main></body></html>`;
}

export function deskPage(buildingId: string, allRows: DeskRow[], origin: string) {
  const b = getBuilding(buildingId), when = clock(b.timeZone);
  const rows = allRows.filter(r => r.arrival.arrivalDate >= when.today);
  const byDay = (a: DeskRow, c: DeskRow) => a.arrival.arrivalDate.localeCompare(c.arrival.arrivalDate);
  const settle = rows.filter(r => r.state === 'settle' && !r.actions.settledAt)
    .sort((a, c) => byDay(a, c) || Number(!!a.actions.messageSentAt) - Number(!!c.actions.messageSentAt));
  const soon = settle.filter(r => r.arrival.arrivalDate <= when.soon), later = settle.filter(r => !soon.includes(r));
  const contact = soon.filter(r => !r.actions.messageSentAt).length, waiting = soon.length - contact;

  const button = (row: DeskRow, state: string, label: string, style = '') => `<button${style && ` class="${style}"`} name="state" value="${state}" aria-label="${h(`${label}, ${row.arrival.guestName}`)}">${h(label)}</button>`;
  const form = (row: DeskRow, buttons: string) => `<form method="post" action="/desk/actions">${hidden('buildingId', b.id)}${hidden('arrivalId', row.arrival.id)}${hidden('attemptId', row.attempt?.submittedAt ? row.attempt.id : '')}${buttons}</form>`;
  const copy = (row: DeskRow, label: string, style = '') => `<button type="button"${style && ` class="${style}"`} data-copy="m-${h(row.arrival.id)}" aria-label="${h(`${label}, ${row.arrival.guestName}`)}" hidden>${h(label)}</button>`;
  const message = (row: DeskRow) => `<details><summary>${h(t('desk.show'))}</summary><textarea class="field message" id="m-${h(row.arrival.id)}" readonly aria-label="Message to ${h(row.arrival.guestName)}">${h(row.message.replaceAll('/guest/', `${origin}/guest/`).replaceAll('/rules/', `${origin}/rules/`))}</textarea></details>`;
  const more = (issues: Issue[]) => issues.map(i => `<details><summary>${h(t('desk.more', { section: i.question.section }))}</summary>${corrections(i).map(rule).join('')}</details>`).join('');
  const answers = (row: DeskRow) => row.attempt?.result ? `<details><summary>${h(t('desk.details'))}</summary><p>${h(t('desk.det.score', { s: row.attempt.result.finalScore.toFixed(1) }))}</p><dl class="facts">${row.issues.map(({ question, result }) => {
    const option = (id: string) => question.options.find(o => o.id === id)!.text;
    const lines = result.unsure ? [t('desk.det.unsure')] : result.leftOpen ? [t('desk.det.open')] : [...result.wrongOptionIds.map(id => t('desk.det.wrong', { option: option(id) })), ...result.missedOptionIds.map(id => t('desk.det.missed', { option: option(id) }))];
    return `<div><dt>${h(question.prompt)}</dt>${lines.map(line => `<dd>${h(line)}</dd>`).join('')}</div>`;
  }).join('')}</dl><p class="quiet small">${h(t('desk.det.sent', { date: when.full(row.attempt.submittedAt!) }))}</p></details>` : '';
  const line = (row: DeskRow, drawing: string, who: string, says: string, does: string, extra: string) => `<li class="arrival" id="arrival-${h(row.arrival.id)}"><div class="drawing">${drawing}</div><div class="who"><h3>${h(row.arrival.guestName)}</h3>${who}</div><div class="rules">${says}</div><div class="do">${does}</div>${extra ? `<div class="extra">${extra}</div>` : ''}</li>`;

  const settleLine = (row: DeskRow) => {
    const first = row.settleIssues.slice(0, 2), rest = row.settleIssues.slice(2), sent = row.actions.messageSentAt;
    return line(row, subjectImage(first[0].question, 56), `<p>${h(when.arrives(row.arrival.arrivalDate))}</p><p class="todo-state">${h(t(sent ? 'desk.todo.waiting' : 'desk.todo.contact'))}</p>`,
      first.map(toSettle).join(''),
      sent ? `<p>${h(t('desk.sentby', { time: when.time(sent) }))}</p>${form(row, button(row, 'settled', t('desk.settle'), 'main') + button(row, 'undo', t('desk.undo'), 'plain'))}`
        : copy(row, t('desk.copy'), 'main') + form(row, button(row, 'sent', t('desk.sent')) + button(row, 'settled', t('desk.settle'))),
      message(row) + rest.map(i => `<details><summary>${h(t('desk.more.settle', { section: i.question.section }))}</summary>${toSettle(i)}</details>`).join('') + more(row.informationIssues) + answers(row));
  };
  const noneLine = (row: DeskRow) => {
    const today = row.arrival.arrivalDate === when.today, sent = row.actions.messageSentAt;
    return line(row, '', `<p class="state">${h(t('desk.state.none'))}</p>${row.attempt ? `<p class="quiet small">${h(t('desk.started'))}</p>` : ''}`,
      `<p>${h(t(today ? 'desk.none.today' : 'desk.none.before'))}${b.arrivalNote ? ` ${h(b.arrivalNote)}` : ''}</p>`,
      sent ? `<p>${h(t('desk.sentby.none', { time: when.time(sent) }))}</p>${form(row, button(row, 'undo', t('desk.undo'), 'plain'))}`
        : copy(row, t(today ? 'desk.copy.rules' : 'desk.copy.link')) + form(row, button(row, 'sent', t('desk.sent'))),
      message(row));
  };
  const infoLine = (row: DeskRow) => line(row, subjectImage(row.issues[0].question, 40),
    `<p class="quiet">${h(t(row.issues.length === 1 ? 'desk.state.info.one' : 'desk.state.info.many'))}</p>`,
    unique(row.informationIssues.flatMap(corrections)).slice(0, 2).map(rule).join(''), '',
    more(row.informationIssues.slice(2)) + answers(row));
  const restLine = (row: DeskRow) => line(row, '', `<p class="quiet">${h(row.actions.settledAt ? t('desk.settledby', { time: when.time(row.actions.settledAt) }) : t('desk.state.ok'))}</p>`,
    row.actions.settledAt ? row.settleIssues.map(toSettle).join('') : '',
    row.actions.settledAt ? form(row, button(row, 'undo', t('desk.undo'), 'plain')) : '', answers(row));

  const days = unique(rows.filter(r => !settle.includes(r)).map(r => r.arrival.arrivalDate)).sort().map(day => {
    const here = rows.filter(r => r.arrival.arrivalDate === day && !settle.includes(r));
    const open = [...here.filter(r => r.state === 'none').map(noneLine), ...here.filter(r => r.state === 'mention').map(infoLine)];
    const rest = here.filter(r => r.state === 'ok' || r.state === 'settle');
    return `<section class="day"><h2>${h(when.day(day))}</h2>${open.length ? `<ul>${open.join('')}</ul>` : ''}${rest.length ? `<details class="nothing"><summary>${h(t('desk.nothing', { x: rest.length }))}</summary><ul>${rest.map(restLine).join('')}</ul></details>` : ''}</section>`;
  }).join('');

  const summary = settle.length ? [contact && t('desk.sum.contact', { a: contact }), waiting && t('desk.sum.waiting', { w: waiting }), later.length && t('desk.sum.later', { l: later.length })].filter(Boolean).join(', ') : t('desk.sum.clear');
  return staffPage(b.id, 'desk', t('desk.title', { building: b.name }), rows.length ? summary : t('desk.empty'),
    `${settle.length ? `<section class="sheet"><h2>${h(t('desk.state.settle'))}</h2><p class="quiet">${h(t('desk.settle.means'))}</p>${soon.length ? `<ul>${soon.map(settleLine).join('')}</ul>` : `<p class="calm">${h(t('desk.soon.none', { d: config.soonDays }))}</p>`}${later.length ? `<details class="later"><summary>${h(t('desk.later', { d: config.soonDays, l: later.length }))}</summary><ul>${later.map(settleLine).join('')}</ul></details>` : ''}</section>` : ''}${days}<p id="copy-status" role="status"></p><p class="quiet small">${h(t('desk.recorded'))}</p>`);
}

export function managerPage(buildingId: string, report: Awaited<ReturnType<Store['manager']>>) {
  const b = getBuilding(buildingId), few = report.firstAttempts < config.smallSampleSize;
  const rules = report.rules.filter(r => r.didntKnow), known = report.rules.filter(r => !r.didntKnow);
  const split = (r: typeof rules[number]) => [
    r.wrong && t('mgr.split.wrong', { w: r.wrong }), r.unsure && (r.unsure === 1 ? t('mgr.split.unsure.one') : t('mgr.split.unsure', { u: r.unsure })), r.leftOpen && t('mgr.split.open', { o: r.leftOpen }),
  ].filter(Boolean).join(', ');
  const row = (r: typeof rules[number]) => `<li>${subjectImage(r, 56)}<p class="count"><strong>${r.didntKnow} of ${r.shown}</strong> ${h(t(r.shown === 1 ? 'mgr.row.one' : 'mgr.row'))}</p><div class="about"><h2>${h(r.prompt)}</h2>${!few && r.didntKnow / r.shown >= config.flagShare ? `<p class="notice">${h(t('mgr.flag'))}</p>` : ''}${r.quotes.map(rule).join('')}<p>${h(split(r))}.${r.mostCommonWrongPick ? ` ${h(t('mgr.pick', { option: r.mostCommonWrongPick }))}` : ''}</p></div></li>`;
  const advice = few ? `<p class="notice">${h(t('mgr.few', { g: report.firstAttempts === 1 ? '1 guest' : `${report.firstAttempts} guests` }))}</p>`
    : `<section class="todo"><h2>${h(t('mgr.todo'))}</h2><ol><li>${h(t('mgr.todo.1'))}</li><li>${h(t('mgr.todo.2'))}</li><li>${h(t('mgr.todo.3'))}</li></ol></section>`;
  return staffPage(b.id, 'manager', t('mgr.title', { building: b.name }), report.firstAttempts ? t('mgr.taken', { t: report.firstAttempts, a: report.totalArrivals }) : t('mgr.empty'),
    `${report.firstAttempts ? advice : ''}${rules.length ? `<ul class="missed${few ? ' thin' : ''}">${rules.map(row).join('')}</ul>` : ''}${known.length ? `<details class="nothing"><summary>${h(t('mgr.known', { x: known.length }))}</summary><ul class="known">${known.map(r => `<li>${subjectImage(r, 32)}<span>${h(r.prompt)}</span></li>`).join('')}</ul></details>` : ''}<p class="quiet small">${h(t('desk.recorded'))}</p>`);
}

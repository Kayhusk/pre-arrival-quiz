import {config, getBuilding} from './config.ts';
import {t} from './text.ts';
import {h} from './views.ts';
import {subjectImage} from './subjects.ts';
import {wholeRules} from './whole-rule.ts';
import type {Quiz} from './model.ts';
import type {Store} from './store.ts';
import {enough, oftenMissed} from './learning.ts';
import {rule, clock, staffPage} from './staff-common.ts';
export function managerPage(buildingId: string, report: Awaited<ReturnType<Store['manager']>>, now = new Date(), current: Quiz | null = null) {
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
  const choices = (r: Row) => {
    const several = r.questions.length > 1;
    const label = several ? t('mgr.versions', { n: r.questions.length }) : t('mgr.choices');
    const version = (q: Row['questions'][number]) => {
      const picked = (n: number) => `<b>${h(t('mgr.picked', { n, s: q.shown }))}</b>`;
      const options = q.options.map(o => `<li><span><strong class="${o.correct ? 'right' : 'belief'}">${h(t(o.correct ? 'mgr.right' : 'mgr.wrong'))}</strong> ${h(o.text)}</span>${picked(o.picked)}</li>`);
      return `<div class="version">
        ${several ? `<h3>${h(q.prompt)}</h3>` : ''}

        <ul>${options.join('')}</ul>
        <ul class="omissions"><li>${h(t('mgr.unsure'))}${picked(q.unsure)}</li><li>${h(t('mgr.open'))}${picked(q.leftOpen)}</li></ul>
      </div>`;
    };
    return `<details class="choices"><summary aria-label="${h(t('mgr.details',{label,prompt:r.prompt}))}">${h(label)}</summary>${r.questions.map(version).join('')}</details>`;
  };
  const row = (r: Row) => {
    const before = r.before ? `<p class="quiet small prior">${h(t('mgr.before', { n: r.before.didntKnow, s: r.before.shown }))}</p>` : '';
    const again = r.again ? `<p class="quiet small prior">${h(t('learn.compare', { b: r.again.before.didntKnow, bs: r.again.before.shown, n: r.again.since.didntKnow, s: r.again.since.shown }))}</p>` : '';
    const flag = r.again && enough(r.again.since) ? t(oftenMissed(r.again.since) ? 'learn.still' : 'learn.better') : !r.few && r.didntKnow / r.shown >= config.flagShare ? t('mgr.flag') : '';
    // Said once above the list if nobody can go by any number yet, and at the rule only if it is this one.
    const small = r.few && !few && !(r.again && enough(r.again.since)) ? `<p class="tag">${h(t('mgr.small'))}</p>` : '';
    const says = (quotes: string[]) => wholeRules(current?.rulesText ?? '', quotes).map(rule).join('');
    const evidence = r.mostCommonWrongPick && r.mostCommonWrongQuote
      ? `<p class="belief">${h(t('mgr.pick', { option: r.mostCommonWrongPick }))}</p>${says([r.mostCommonWrongQuote])}`
      : says(r.quotes);
    const rounded=Math.round(100*r.didntKnow/r.shown);
    const percent=rounded===0&&r.didntKnow?'<1%':rounded===100&&r.didntKnow<r.shown?'>99%':rounded+'%';
    const figures = r.didntKnow
      ? `<p class="count"><strong>${h(percent)}</strong> <span class="each">${h(t('mgr.each',{n:r.didntKnow,s:r.shown}))}</span></p>${bar(r)}${small}<ul class="split">${split(r)}</ul>`
      : `<p>${h(r.shown === 1 ? t('mgr.known.one') : t('mgr.known.count', { s: r.shown }))}</p>`;
    return `<li>${subjectImage(r, 48)}
      <h2 class="prompt">${h(r.prompt)}</h2>
      <div class="figures">${figures}${before}${again}</div>
      ${r.didntKnow || flag ? `<div class="about">${flag ? `<p class="notice">${h(flag)}</p>` : ''}${r.didntKnow ? evidence : ''}</div>` : ''}
      ${choices(r)}
    </li>`;
  };
  const guests = t(report.firstAttempts===1?'mgr.person':'mgr.people',{n:report.firstAttempts});
  const advice = few ? `<p class="notice">${h(t('mgr.few', { g: guests, n: config.smallSampleSize }))}</p>`
    : `<section class="todo"><h2>${h(t('mgr.todo'))}</h2><ol><li>${h(t('mgr.todo.1'))}</li><li>${h(t('mgr.todo.2'))}</li><li>${h(t('mgr.todo.3'))}</li></ol></section>`;
  /** What the quiz in use asks again because guests got it wrong, and how it is going since. */
  const learned = report.rulesAvailable && current?.rulesHash === report.rulesHash ? current.generation?.learned ?? [] : [];
  const learnedLines = learned.map(l => {
    const since = report.rules.find(r => r.ruleId === l.ruleId)?.again?.since, about = l.subject[0].toLowerCase() + l.subject.slice(1);
    const before = [t(l.asked ? 'learn.before' : 'learn.missed', { n: l.didntKnow, s: l.shown }), l.wrongPick && t('learn.pick', { option: l.wrongPick })].filter(Boolean).join(' ');
    return `<p>${h(t(l.asked ? 'learn.asked' : 'learn.notasked', { about, subject: l.subject }))} ${h(before)}${l.asked ? ` <strong>${h(since?.shown ? t('learn.since', { n: since.didntKnow, s: since.shown }) : t('learn.since.none'))}</strong>` : ''}</p>`;
  }).join('');
  const learnedPart = learnedLines && `<section class="todo"><h2>${h(t('learn.title'))}</h2>${learnedLines}</section>`;
  const from = report.firstDay ? when.date(report.firstDay) : '', to = report.lastDay ? when.date(report.lastDay) : '';
  const taken = report.firstAttempts + report.earlierAttempts;
  const summary = !report.rulesAvailable ? t('mgr.unavailable') : !taken ? t('mgr.empty')
    : !report.firstAttempts ? t('mgr.changed') : t('mgr.taken', { t: taken, a: report.totalArrivals });
  const scope = report.earlierAttempts ? t('mgr.current.count', { n: report.firstAttempts }) : t('mgr.current');
  return staffPage(b.id, 'manager', t('mgr.title', { building: b.name }), summary,
    `${report.demoCount?`<p class="quiet hint">${h(t(report.demoCount===1?'mgr.sample':'mgr.samples',{n:report.demoCount}))}</p>`:''}
    ${report.earlierAttempts && report.firstAttempts?`<p class="hint">${h(scope)}</p>`:''}
    ${report.firstAttempts && few?advice:''}
    ${rules.length ? `<section class="missed"><div class="heads"><span>${h(t('mgr.head.rule'))}</span><span>${h(t('mgr.head.count'))}</span></div><ul>${rules.map(row).join('')}</ul></section>` : ''}
    ${known.length ? `<section class="missed"><h2 class="heads">${h(t('mgr.known', { x: known.length }))}</h2><ul>${known.map(row).join('')}</ul></section>` : ''}
    ${report.firstAttempts && !few?advice:''}${learnedPart}
    ${report.totalArrivals && report.rulesAvailable && !report.earlierAttempts ? `<p class="quiet hint">${h(from === to ? t('mgr.counted.one', { from }) : t('mgr.counted', { from, to }))}</p>` : ''}`);
}

import type {Quiz} from './model.ts';
import type {GenerationRun} from './generation-store.ts';
import {config,getBuilding} from './config.ts';
import {h} from './views.ts';
import {t} from './text.ts';
import {enough,missedRules} from './learning.ts';
import type {Learned} from './learning.ts';
import type {Store} from './store.ts';

type Report=Awaited<ReturnType<Store['manager']>>;
const missedBy=(l:Learned)=>t('learn.missed',{n:l.didntKnow,s:l.shown})+(l.wrongPick?' '+t('learn.pick',{option:l.wrongPick}):'');
/** What the button would do now, said before it is pressed. */
function nextPanel(current:Quiz|null,report:Report) {
  const missed=missedRules(report.rules),fewest=config.smallSampleSize;
  if(!missed.length) return `<p>${h(report.rules.some(enough)?t('learn.none',{p:Math.round(config.flagShare*100)}):t('learn.few',{g:report.firstAttempts,n:fewest}))}</p>`;
  const waiting=missed.filter(l=>current?.rulesHash===report.rulesHash&&current.generation?.learned?.some(old=>old.asked&&old.ruleId===l.ruleId)&&!enough(report.rules.find(r=>r.ruleId===l.ruleId)?.again?.since??{shown:0,didntKnow:0}));
  if(waiting.length===missed.length) return `<p>${h(t('learn.wait',{n:fewest}))}</p>`;
  return `<p>${h(t('learn.next'))}</p><ul class="learn">${missed.map(l=>`<li>${h(l.subject)}: ${h(missedBy(l))}</li>`).join('')}</ul>`;
}

export function generationPanel(buildingId:string,ready:boolean,current:Quiz|null,run:GenerationRun|null,unavailableReason?:string|null,counts?:Report) {
  const b=getBuilding(buildingId), report=run?.report;
  const date=(value:string)=>new Intl.DateTimeFormat('en-US',{timeZone:b.timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
  const cost=report?.cost as {knownUsd?:number;complete?:boolean}|undefined;
  const rejections=report?.rejections as {rule:string;reasons:string[]}[]|undefined;
  return `<section class="todo" id="quiz-making"><h2>Questions for new guests</h2><p>${h(ready?'Make a checked quiz from the current house rules. Guests who have started keep their own version.':unavailableReason??'Recorded mode. Live generation needs both AI services; guests use the checked recorded quizzes.')}</p>
    ${current?`<p>Current quiz made ${h(date(current.recordedAt))}. <a href="/rules/${h(b.id)}">Read the house rules</a>.</p>`:'<p>No checked quiz is ready for this house.</p>'}
    ${counts?.rulesAvailable&&ready?nextPanel(current,counts):''}
    <p>Up to ${config.generation.dailyLimit} quiz-making attempts per building per day. Online, at most ${config.hostedDailyQuizLimit} across all buildings per UTC day. Failed attempts count too.</p>
    ${ready?`<form method="post" action="/manager/quizzes"><input type="hidden" name="buildingId" value="${h(b.id)}"><button${run?.status==='running'?' disabled':''}>Make a new quiz</button></form>`:''}
    ${Array.isArray(report?.warnings)?report.warnings.map(w=>`<p role="status">${h(String(w))}</p>`).join(''):''}
    ${run?`<p role="status">${h(run.status==='active'?'The new checked quiz is ready.':run.status==='running'?`A quiz is being made since ${date(run.startedAt)}.`:run.status==='expired'?'The last job expired. Its quiz was not activated.':String(report?.message??'The last attempt failed. No unchecked quiz was used.'))}</p>
      <details><summary>How this quiz was checked</summary><p>Started ${h(date(run.startedAt))}; ${h(run.status)}.</p><p>Source address: ${h(String(report?.sourceUrl??b.rulesUrl))}</p>
      <p>Rules version: ${h(String(report?.rulesHash??'not fetched'))}</p><p>${Number(report?.written??0)} written, ${Number(report?.accepted??0)} checked, ${Number(report?.selected??0)} selected${report?.strategy?`, chosen ${h(String(report.strategy))}`:''}. ${Math.round(Number(report?.durationMs??0)/1000)} seconds.</p>
      <p>Known cost: $${Number(cost?.knownUsd??0).toFixed(4)}, including token-based estimates.${cost?.complete?'':' Some calls have no reported cost; this is a partial total.'}</p>
      <p>Writer: ${h(config.generation.writerModel)}. Checker: ${h(config.generation.judgeModel)}.</p>
      ${Array.isArray(report?.calls)?report.calls.filter(c=>c.error).map(c=>`<p>${h(c.service)} attempt ${Number(c.attempt)}: ${h(c.error.name)}${c.error.status?` (HTTP ${Number(c.error.status)})`:''}${c.error.code?` ${h(c.error.code)}`:''}${c.stopReason?`; stop reason ${h(c.stopReason)}`:''}.</p>`).join(''):''}
      ${rejections?.length?`<ul>${rejections.map(r=>`<li>${h(r.rule)}: ${h(r.reasons.join(' '))}</li>`).join('')}</ul>`:''}</details>`:''}</section>`;
}

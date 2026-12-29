import {hidden} from './staff-common.ts';
import {requestId} from './idempotency.ts';
import {lostTopics} from './withdraw.ts';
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
  if(!missed.length) return '';
  const waiting=missed.filter(l=>current?.rulesHash===report.rulesHash&&current.generation?.learned?.some(old=>old.asked&&old.ruleId===l.ruleId)&&!enough(report.rules.find(r=>r.ruleId===l.ruleId)?.again?.since??{shown:0,didntKnow:0}));
  if(waiting.length===missed.length) return `<p>${h(t('learn.wait',{n:fewest}))}</p>`;
  return `<p>${h(t('learn.next'))}</p><ul class="learn">${missed.map(l=>`<li>${h(l.subject)}: ${h(missedBy(l))}</li>`).join('')}</ul>`;
}

/** Why the next quiz learns nothing from guests yet. */
const nothingLearned=(report:Report)=>missedRules(report.rules).length?'':`<p>${h(report.rules.some(enough)?t('learn.none',{p:Math.round(config.flagShare*100)}):t('learn.few',{g:report.firstAttempts,n:config.smallSampleSize}))}</p>`;

/** Why written questions aren't in the quiz, counted, in the manager's words. */
function leftOut(report:Record<string,unknown>) {
  const rejected=(Array.isArray(report.rejections)?report.rejections:[]) as {reasons:string[]}[],spare=Number(report.accepted??0)-Number(report.selected??0);
  const why=(reasons:string[])=>{const all=reasons.join(' ');
    return /same rule|already covered/.test(all)?'learn.out.same':/Not judged/.test(all)?'learn.out.unjudged':/^Option \d/.test(all)?'learn.out.unclear':/sentence|quote|number/.test(all)?'learn.out.quote':'learn.out.form';};
  const counts=new Map<ReturnType<typeof why>,number>();for(const r of rejected) counts.set(why(r.reasons),(counts.get(why(r.reasons))??0)+1);
  return [spare>0&&Number(report.selected)>0&&t('learn.out.spare',{x:spare,n:config.maxQuestions}),...[...counts].map(([key,x])=>t(key,{x}))].filter(Boolean).map(text=>`<li>${h(text)}</li>`).join('');
}
/** The questions new guests get, with the right answers: open as soon as somebody has made them. */
const topicNames=(ids:string[])=>ids.map(id=>config.topics.find(t=>t.id===id)?.name??id).join(', ');
function questionList(quiz:Quiz,open:boolean,editable:boolean) {
  const required=getBuilding(quiz.buildingId).mustAsk;
  const floor=quiz.questions.length<=config.minQuestions;
  const items=quiz.questions.map((q,i)=>{
    const lost=lostTopics(quiz,q,required);
    const action=!editable||floor?'':`<details class="remove">
      <summary aria-label="${h(t('pull.label',{n:i+1}))}">${h(t('pull.start'))}</summary>
      <form action="/manager/remove" method="post">
        ${hidden('buildingId',quiz.buildingId)}${hidden('quizId',quiz.id)}${hidden('questionId',q.id)}${hidden('requestId',requestId())}
        <p>${h(t('pull.warning'))}</p>
        <label>${h(t('pull.reason'))}<input class="field" type="text" name="reason" required pattern=".*\\S.*"></label>
        ${lost.length?`<label><input type="checkbox" name="acknowledge" value="1" required> ${h(t('pull.ack',{topics:topicNames(lost)}))}</label>`:''}
        <button type="submit" class="main">${h(t('pull.start'))}</button>
      </form></details>`;
    return `<li><strong>${h(q.prompt)}</strong>
      <ul>${q.options.map(o=>`<li><b>${h(t(q.correctOptionIds.includes(o.id)?'mgr.right':'mgr.wrong'))}</b> ${h(o.text)}</li>`).join('')}</ul>${action}</li>`;
  });
  return `<details class="questions"${open?' open':''}><summary>${h(t('learn.questions',{n:items.length}))}</summary>
    ${!editable?`<p>${h(t('pull.check'))}</p>`:floor?`<p>${h(t('pull.limit',{n:config.minQuestions}))}</p>`:''}
    <ol>${items.join('')}</ol></details>`;
}

export function generationPanel(buildingId:string,ready:boolean,current:Quiz|null,run:GenerationRun|null,unavailableReason?:string|null,counts?:Report,justMade=false) {
  const b=getBuilding(buildingId), report=run?.report;
  const date=(value:string)=>new Intl.DateTimeFormat('en-US',{timeZone:b.timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
  const cost=report?.cost as {knownUsd?:number;complete?:boolean}|undefined;
  const made=justMade&&run?.status==='active'&&run.quizId===current?.id,left=report?leftOut(report):'';
  const read=counts?.rulesAvailable&&counts.rulesReadAt&&current?date(counts.rulesReadAt):'',stale=counts?.rulesHash!==current?.rulesHash;
  const note=!run||run.status==='active'?(made?t('learn.made'):''):run.status==='running'?`A quiz is being made since ${date(run.startedAt)}.`:run.status==='expired'?`The attempt of ${date(run.startedAt)} ran out of time. Its quiz was not used.`:`${date(run.startedAt)}: ${String(report?.message??'The last attempt failed. No unchecked quiz was used.')}`;
  return `<section class="todo" id="quiz-making"><h2>Questions for new guests</h2>
    <p>${current?h(t('make.current',{date:date(current.recordedAt)})):'No checked quiz is ready for this house.'} ${h(ready?t('make.what'):unavailableReason??'Recorded mode. Live generation needs both AI services; guests use the checked recorded quizzes.')}</p>
    ${read&&stale?`<p>${h(t('learn.rules.changed',{read}))}</p>`:''}
    ${counts?.rulesAvailable&&ready?nextPanel(current,counts):''}
    ${ready?`<form method="post" action="/manager/quizzes"><input type="hidden" name="buildingId" value="${h(b.id)}"><button class="main"${run?.status==='running'?' disabled':''}>Make a new quiz</button></form>
    <p class="working" role="status" data-text="${h(t('make.working'))}"></p><p class="working seconds" aria-hidden="true" data-text="${h(t('make.seconds'))}"></p>`:''}
    ${Array.isArray(report?.warnings)?report.warnings.map(w=>`<p role="status">${h(String(w))}</p>`).join(''):''}
    ${note?`<p role="status"${made?' class="made"':''}>${h(note)}</p>`:''}
    ${current?questionList(current,made,!!counts?.rulesAvailable&&!stale):''}
    <details><summary>${h(t('make.more'))}</summary>
      <p>${h(t('make.kept'))} <a href="/rules/${h(b.id)}">Read the house rules</a>.</p>
      ${read&&!stale?`<p>${h(t('learn.rules.same',{read}))}</p>`:''}
      ${counts?.rulesAvailable&&ready?nothingLearned(counts):''}
      <p>Up to ${config.generation.dailyLimit} quiz-making attempts per building per day. Online, at most ${config.hostedDailyQuizLimit} across all buildings per UTC day. Failed attempts count too.</p>
      ${run?`<h3>${h(t(run.status==='active'?'learn.how':'learn.how.last'))}</h3><p>Started ${h(date(run.startedAt))}, took ${Math.round(Number(report?.durationMs??0)/1000)} seconds. Rules read from ${h(String(report?.sourceUrl??b.rulesUrl))}</p>
      <p>${h(t('learn.counts',{w:Number(report?.written??0),c:Number(report?.accepted??0),s:Number(report?.selected??0)}))}${report?.strategy?` Chosen ${h(String(report.strategy))}.`:''}</p>${left?`<ul>${left}</ul>`:''}
      <p>Known cost: $${Number(cost?.knownUsd??0).toFixed(4)}, including token-based estimates.${cost?.complete?'':' Some calls have no reported cost; this is a partial total.'}</p>
      <p>Writer: ${h(config.generation.writerModel)}. Checker: ${h(config.generation.judgeModel)}.</p>
      ${Array.isArray(report?.calls)?report.calls.filter(c=>c.error).map(c=>`<p>${h(c.service)} attempt ${Number(c.attempt)}: ${h(c.error.name)}${c.error.status?` (HTTP ${Number(c.error.status)})`:''}${c.error.code?` ${h(c.error.code)}`:''}${c.stopReason?`; stop reason ${h(c.stopReason)}`:''}.</p>`).join(''):''}
      `:''}</details></section>`;
}

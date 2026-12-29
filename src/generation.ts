import {randomInt,randomUUID} from 'node:crypto';
import {AppError,config,quizSettings} from './config.ts';
import type {AiClients,ChoiceReply,Usage} from './ai-clients.ts';
import {candidateSchema,outputSchema} from './generation-request.ts';
import type {Candidate} from './generation-request.ts';
import type {Quiz,Question} from './model.ts';
import {GenerationStore} from './generation-store.ts';
import type {RuleSource} from './rule-source.ts';
import {sourceHash} from './rules.ts';
import {normalizeQuote} from './quizzes.ts';
import {chooseCandidates} from './selection.ts';
import {bounded} from './deadline.ts';
import {wholeSourceSentences} from './source-sentences.ts';
import {assignRuleIds,sameRule} from './rule-identity.ts';
import {askAgain,missedRules,type Learned} from './learning.ts';
import type {Store} from './store.ts';
import {providerCall,type CallRecord} from './provider-call.ts';
import {partsNotTold} from './rules-page.ts';

const flat=(s:string)=>normalizeQuote(s).replaceAll('*','').toLowerCase();
export const numbers=(s:string)=>[...flat(s).matchAll(/\$?\d+(?::\d\d)?(?:\.\d+)?/g)].map(m=>m[0].replace('$','').replace(/:00$/,''));
export function candidateProblems(input:unknown,page:string):string[] {
  const shape=candidateSchema.safeParse(input);
  if(!shape.success) return ['Question does not match the required form.'];
  const q=shape.data,out:string[]=[];
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(q.rule)||!q.section.trim()||!q.applies.trim()||!q.question.trim()) out.push('Missing rule, heading, condition or question.');
  if(q.everyone&&/^if\b/i.test(q.applies.trim())) out.push('A rule for every guest cannot have a conditional heading.');
  if(q.options.length!==4||new Set(q.options.map(o=>flat(o.text))).size!==4||q.options.some(o=>!o.text.trim())) out.push('Four different nonempty options are required.');
  const right=q.options.filter(o=>o.right).length;
  if(right<1||right>config.maxCorrectOptions) out.push('One or two right options are required.');
  if(q.sentences.length<1||q.sentences.length>3) out.push('One to three complete source sentences are required.');
  const whole=wholeSourceSentences(page);
  for(const s of q.sentences) if(!s.trim()||!whole.some(sentence=>normalizeQuote(sentence)===normalizeQuote(s))) out.push('A complete source sentence is missing from the rules page.');
  for(const o of q.options) {
    if(!o.quote.trim()||!flat(page).includes(flat(o.quote))) out.push('An option quote is missing from the rules page.');
    if(o.right) for(const n of numbers(o.text)) if(![o.quote,q.question].flatMap(numbers).includes(n)) out.push(`The right option's number ${n} is absent from its quote and question.`);
  }
  return [...new Set(out)];
}
export function wantedProbability(reply:ChoiceReply,wanted:string) {
  const values=Object.values(reply.probabilities);
  if(Object.keys(reply.probabilities).sort().join(',')!=='contradicts,says_nothing,supports'||values.some(p=>!Number.isFinite(p)||p<0||p>1)||Math.abs(values.reduce((a,b)=>a+b,0)-1)>0.02) return 0;
  return reply.probabilities[wanted]??0;
}
export type CheckedCandidate={candidate:Candidate;question:Question;verdicts:ChoiceReply[];arrivalVerdict:ChoiceReply};
export type Rejection={rule:string;reasons:string[];candidate:unknown;verdicts?:ChoiceReply[]};
export type GenerationReport={sourceUrl:string;rulesHash?:string;settings:Record<string,unknown>;written:number;accepted:number;selected:number;rejections:Rejection[];calls:CallRecord[];warnings?:string[];/** How the questions were chosen, and the rules and counts it learned from. */strategy?:'by risk'|'by risk and past mistakes';learned?:Learned[];durationMs:number;error?:string;message?:string;fallbackQuizId?:string|null;cost:{knownUsd:number;complete:boolean;kind:'contains-estimates'};checked?:CheckedCandidate[]};

type Counts=(buildingId:string)=>ReturnType<Store['manager']>;
export class QuizGeneration {
  jobs:GenerationStore; source:RuleSource; clients:AiClients; now:()=>Date; /** What guests got wrong, as the manager's page counts it. */ counts?:Counts;
  constructor(jobs:GenerationStore,source:RuleSource,clients:AiClients,now=()=>new Date(),counts?:Counts) {this.jobs=jobs;this.source=source;this.clients=clients;this.now=now;this.counts=counts;}
  ready() {return this.clients.ready();}
  unavailableReason() {return this.clients.unavailableReason?.()??'Live generation needs both AI services. The checked recorded quizzes remain available.';}
  async make(buildingId:string) {
    if(!this.ready()) throw new AppError(503,'recorded_mode',this.unavailableReason());
    const id=await this.jobs.reserve(buildingId),started=this.now().getTime(),ticking=performance.now();
    const {getBuilding}=await import('./config.ts');
    const report:GenerationReport={sourceUrl:new URL(getBuilding(buildingId).rulesUrl,this.source.origin).href,settings:{...quizSettings(),generation:structuredClone(config.generation),hostedDailyQuizLimit:config.hostedDailyQuizLimit},written:0,accepted:0,selected:0,rejections:[],calls:[],durationMs:0,cost:{knownUsd:0,complete:true,kind:'contains-estimates'}};
    const update=()=>{report.durationMs=this.now().getTime()-started;report.cost.knownUsd=report.calls.reduce((s,c)=>s+(c.usage.costUsd??0),0);report.cost.complete=report.calls.every(c=>c.usage.costUsd!==null);};
    let quiz:Quiz|undefined;
    try {
      quiz=await bounded(async signal=>{
        const rules=await this.source.refresh(buildingId,signal);
        if(rules.cached) throw new AppError(502,'rules_unreachable','The rules address is unavailable. No AI call was made. The last checked quiz stays available for its stored rules.');
        report.rulesHash=rules.hash;
        await this.jobs.checkpoint(id,report,rules.hash);
        if(this.clients.prepare) await bounded(()=>this.clients.prepare!(),config.generation.judgeTimeoutMs,signal);
        const required=config.selection.requiredTopics.filter(topic=>(config.generation.topicPatterns[topic]??[]).some(pattern=>new RegExp(pattern,'i').test(rules.text)));
        const history=(await this.jobs.db.query<{definition:Quiz}>(`SELECT definition FROM quiz_versions WHERE building_id=$1 ORDER BY definition->>'recordedAt' DESC,id`,[buildingId])).rows.map(r=>r.definition);
        const counted=await this.counts?.(buildingId);
        const learned=counted?.rulesAvailable&&counted.rulesHash===rules.hash?missedRules(counted.rules):[];
        const again=askAgain(learned,history,rules.text);
        report.strategy=learned.length?'by risk and past mistakes':'by risk';report.learned=learned;
        const checked:CheckedCandidate[]=[];
        // The question that tests the old belief carries the old rule's name, so before and since count the same mistake.
        const retests=new Map<string,Question>(),tried=new Set<string>();
        const named=()=>{
          const kept=[...retests].map(([ruleId,question])=>({...question,ruleId}));
          const others=assignRuleIds(checked.map(c=>c.question).filter(q=>![...retests.values()].includes(q)),rules.text,history.map(quiz=>({...quiz,questions:quiz.questions.filter(q=>!retests.has(q.ruleId))})));
          const taken=new Set([...retests.keys(),...others.map(q=>q.ruleId)]);
          const all=[...kept,...others.map(q=>{if(!retests.has(q.ruleId)) return q;let id=`${q.ruleId}-other`;while(taken.has(id)) id+='-new';taken.add(id);return {...q,ruleId:id};})];
          return checked.map(c=>all.find(q=>q.id===c.question.id)!);
        };
        const notAsked=()=>again.filter(a=>!retests.has(a.ruleId));
        /** Somebody who still holds the belief has to get the new question wrong: its right answer must contradict the belief. */
        const findRetests=async(signal:AbortSignal)=>{
          for(const [i,a] of again.entries()) for(const {question} of checked) {
            if(retests.has(a.ruleId)||tried.has(`${a.ruleId} ${question.id}`)||[...retests.values()].includes(question)||!a.tests(question)) continue;
            if(a.from===null) {retests.set(a.ruleId,question);continue;}
            const truth=`Question: ${question.prompt} Answer: ${question.options.filter(o=>question.correctOptionIds.includes(o.id)).map(o=>o.text).join('. ')}`;
            tried.add(`${a.ruleId} ${question.id}`);
            const verdict=await providerCall('judge',report.calls,signal,s=>this.clients.relation(truth,a.from!,learned[i].wrongPick!,s)).catch(error=>{if(signal.aborted) throw error;return null;});
            const sure=verdict?wantedProbability(verdict,'contradicts'):0;
            if(sure>=(learned[i].contradicts??0)) learned[i].contradicts=sure;
            if(sure>=config.generation.relationThreshold) retests.set(a.ruleId,question);
          }
        };
        const missing=()=>required.filter(topic=>!checked.some(c=>c.question.topics?.includes(topic)));
        const recovery=()=>{
          const untouched=new Set(partsNotTold(rules.text,checked.flatMap(c=>c.candidate.sentences)).filter(part=>!part.some).map(part=>flat(part.title)));
          const cost=(candidate:Candidate)=>Math.max(0,...candidate.consequences.map(kind=>config.generation.consequenceCosts[kind]??0));
          return report.rejections.flatMap(r=>{
          const parsed=candidateSchema.safeParse(r.candidate);if(!parsed.success) return [];
          const candidate=parsed.data;
          if(!r.reasons.some(reason=>/^Option \d+:/.test(reason))||checked.some(c=>sameRule(c.question,toQuestion(candidate,false),rules.text))) return [];
          const neighbors=checked.filter(c=>flat(c.candidate.section)===flat(candidate.section));
          if(!untouched.has(flat(candidate.section))&&cost(candidate)<=Math.max(0,...neighbors.map(c=>cost(c.candidate)))) return [];
          return [{rule:candidate.rule,reasons:r.reasons.map(reason=>{
            const option=reason.match(/^Option (\d+):/);return option?`${reason} Unclear option: ${candidate.options[Number(option[1])-1]?.text??''}`:reason;
          })}];
          }).filter((r,i,all)=>all.findIndex(other=>other.rule===r.rule)===i);
        };
        for(let round=0;round<2;round++) {
          const runRound=async(signal:AbortSignal)=>{
          const recover=recovery();
          const count=round===0?config.generation.candidateCount:Math.max(config.minQuestions-checked.length,missing().length,recover.length,notAsked().length,1)+config.generation.refillExtra;
          const retryRules=notAsked().map(a=>({...a.forWriter,rule:round?`${a.forWriter.rule}-2`:a.forWriter.rule}));
          const writer=await providerCall('writer',report.calls,signal,s=>this.clients.write(rules.text,count,checked.map(c=>c.candidate.rule),missing(),s,recover,retryRules),value=>{
            const shape=outputSchema.safeParse(value.output);
            if(!shape.success||shape.data.questions.length>count) throw new AppError(502,'writer_form','The writer returned an incomplete or malformed quiz. No unchecked questions were used.');
          });
          update();
          const parsed=outputSchema.safeParse(writer.output);
          if(!parsed.success||parsed.data.questions.length>count) throw new AppError(502,'writer_form','The writer returned an incomplete or malformed quiz. No unchecked questions were used.');
          report.written+=parsed.data.questions.length;
          await this.jobs.checkpoint(id,report);
          // Bound concurrency, while retaining deterministic candidate order and a complete rejection record.
          const candidates=parsed.data.questions;
          for(let from=0;from<candidates.length;from+=config.generation.judgeConcurrency) {
            const batch=await Promise.all(candidates.slice(from,from+config.generation.judgeConcurrency).map(async candidate=>{
              const reasons=candidateProblems(candidate,rules.text),verdicts:ChoiceReply[]=[];
              if(checked.some(c=>c.candidate.rule===candidate.rule)) reasons.push('This rule is already covered.');
              try {
              if(!reasons.length) {
                for(const option of candidate.options) {
                  const verdict=await providerCall('judge',report.calls,signal,s=>this.clients.relation(rules.text,candidate.question,option.text,s),value=>{
                    if(wantedProbability(value,'supports')===0&&wantedProbability(value,'contradicts')===0&&wantedProbability(value,'says_nothing')===0) throw new AppError(502,'judge_form','The answer check was malformed.');
                  });
                  verdicts.push(verdict);
                  const wanted=option.right?'supports':'contradicts';
                  if(wantedProbability(verdict,wanted)<config.generation.relationThreshold) reasons.push(`Option ${verdicts.length}: ${wanted} below ${config.generation.relationThreshold}.`);
                }
              }
              if(reasons.length) return {kind:'rejected' as const,candidate,reasons,verdicts};
              const arrivalVerdict=await providerCall('judge',report.calls,signal,s=>this.clients.about(candidate.sentences,s),value=>{
              // A malformed classification cannot silently turn an action rule into information.
                if(Object.keys(value.probabilities).sort().join(',')!==['bring','arrange','let_in','arrival_facts','behaviour','leaving','charges'].sort().join(',')||!Object.values(value.probabilities).every(p=>Number.isFinite(p)&&p>=0&&p<=1)||Math.abs(Object.values(value.probabilities).reduce((a,b)=>a+b,0)-1)>0.02) throw new AppError(502,'judge_form','The rule check returned an invalid classification.');
              });
              const before=['bring','arrange','let_in'].reduce((sum,k)=>sum+(arrivalVerdict.probabilities[k]??0),0)>=config.generation.beforeArrivalThreshold;
              const question=toQuestion(candidate,before);
              return {kind:'checked' as const,candidate,question,verdicts,arrivalVerdict};
              } catch(error) {
                if(signal.aborted) throw error;
                return {kind:'rejected' as const,candidate,reasons:['Not judged: the checker failed twice.'],verdicts};
              }
            }));
            for(const entry of batch) {
              if(entry.kind==='rejected') report.rejections.push({rule:entry.candidate.rule,reasons:entry.reasons,candidate:entry.candidate,verdicts:entry.verdicts});
              else if(checked.some(c=>sameRule(c.question,entry.question,rules.text))) report.rejections.push({rule:entry.candidate.rule,reasons:['Asks about the same rule.'],candidate:entry.candidate,verdicts:entry.verdicts});
              else checked.push(entry);
            }
            signal.throwIfAborted();report.accepted=checked.length;update(); await this.jobs.checkpoint(id,report);
          }
          await findRetests(signal);
          };
          const available=config.generation.totalTimeoutMs-(performance.now()-ticking)-config.generation.activationReserveMs;
          if(available<=0) {
            if(checked.length<config.minQuestions) throw new AppError(504,'generation_timeout','The time limit was reached before enough questions were checked.');
            report.warnings=[...(report.warnings??[]),'Skipped the extra round to keep enough time to activate the checked quiz.'];break;
          }
          try {await bounded(runRound,round>0&&checked.length>=config.minQuestions?Math.min(config.generation.refillTimeoutMs,available):available,signal);}
          catch(error) {
            if(signal.aborted||checked.length<config.minQuestions) throw error;
            report.warnings=[...(report.warnings??[]),`The extra round or checks did not finish. Kept ${checked.length} checked questions.`];break;
          }
          if(checked.length>=config.minQuestions&&!missing().length&&!recovery().length&&!notAsked().length) break;
        }
        if(checked.length<config.minQuestions) throw new AppError(502,'not_enough_checked','Too few rules for a quiz: fewer than five distinct rules passed checking. Read the house rules instead.');
        report.warnings=[...(report.warnings??[]),...missing().map(topic=>`No checked question about ${topic}. Read that part of the rules with the guest.`)];
        const questions=chooseCandidates(named(),config.maxQuestions,true,[...retests.keys()]);
        for(const l of learned) l.asked=retests.has(l.ruleId)&&questions.some(q=>q.id===retests.get(l.ruleId)!.id);
        report.selected=questions.length;report.checked=checked.map(c=>({...c,question:questions.find(q=>q.id===c.question.id)??c.question}));
        const fresh=await this.source.refresh(buildingId,signal);
        if(fresh.cached||fresh.hash!==rules.hash) throw new AppError(409,'rules_changed_during_generation','The rules changed or became unavailable while this quiz was being made. No new quiz was activated.');
        signal.throwIfAborted();update();
        const quiz:Quiz={id:`${buildingId}-live-${randomUUID()}`,buildingId,rulesText:rules.text,rulesHash:sourceHash(rules.text),recordedAt:this.now().toISOString(),provenance:'Claude questions checked against the full rules page by code and Jev.',questions,weights:questions.map((_,i)=>config.weightRatio**i),settingsSnapshot:report.settings,generation:structuredClone(report)};
        return quiz;
      },config.generation.totalTimeoutMs);
      // No network call is held inside the short activation transaction.
      await this.jobs.finish(id,report,quiz);
      return {id,status:'active' as const,quizId:quiz.id,report};
    } catch(error) {
      report.error=error instanceof AppError?error.code:'generation_failed';
      report.message=error instanceof AppError?error.message:'The AI service did not return a checked quiz. No unchecked questions were used.';
      // An interrupted or failed provider call may have charged without reporting its usage.
      if(!['rules_unreachable','not_enough_checked','writer_form','rules_changed_during_generation'].includes(report.error)) report.cost.complete=false;
      const complete=report.cost.complete;update();report.cost.complete&&=complete;
      const current=(await this.jobs.db.query<{id:string;rules_hash:string}>(`SELECT q.id,q.rules_hash FROM quiz_versions q JOIN current_quizzes c ON c.quiz_id=q.id WHERE c.building_id=$1`,[buildingId])).rows[0];
      const latestSource=(await this.jobs.db.query<{rules_hash:string|null}>('SELECT rules_hash FROM rule_sources WHERE building_id=$1',[buildingId])).rows[0];
      const knownHash=latestSource?.rules_hash??report.rulesHash;
      report.fallbackQuizId=current&&(!knownHash||current.rules_hash===knownHash)?current.id:null;
      await this.jobs.finish(id,report);
      return {id,status:'failed' as const,quizId:null,report};
    }
  }
}

function toQuestion(candidate:Candidate,beforeArrival:boolean):Question {
  const shuffled=candidate.options.slice();
  for(let i=shuffled.length-1;i>0;i--) {const j=randomInt(i+1);[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
  return {id:candidate.rule,ruleId:candidate.rule,prompt:candidate.question,section:candidate.section,condition:candidate.applies,beforeArrival,everyone:candidate.everyone,
    options:shuffled.map((o,i)=>({id:String.fromCharCode(97+i),text:o.text,quote:o.quote})),correctOptionIds:shuffled.flatMap((o,i)=>o.right?[String.fromCharCode(97+i)]:[]),
    quotes:candidate.sentences,topics:candidate.topics,consequences:candidate.consequences};
}

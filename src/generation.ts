import {runWriterRound} from './generation-round.ts';
import {randomUUID} from 'node:crypto';
import {AppError, config, quizSettings} from './config.ts';
import type {AiClients} from './ai-clients.ts';
import {candidateSchema} from './generation-request.ts';
import type {Candidate} from './generation-request.ts';
import type {Quiz, Question} from './model.ts';
import {GenerationStore} from './generation-store.ts';
import type {RuleSource} from './rule-source.ts';
import {sourceHash} from './rules.ts';
import {chooseCandidates} from './selection.ts';
import {bounded} from './deadline.ts';
import {assignRuleIds, sameRule} from './rule-identity.ts';
import {askAgain, missedRules} from './learning.ts';
import type {Store} from './store.ts';
import {providerCall} from './provider-call.ts';
import {partsNotTold} from './rules-page.ts';
import {flat, candidateProblems, wantedProbability} from './generation-checks.ts';
import type {CheckedCandidate, Rejection, GenerationReport} from './generation-types.ts';
import {toQuestion} from './generation-question.ts';
export {candidateProblems,numbers,wantedProbability} from './generation-checks.ts';
export type {CheckedCandidate,Rejection,GenerationReport} from './generation-types.ts';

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
          const runRound=(signal:AbortSignal)=>runWriterRound({clients:this.clients,jobs:this.jobs,id,report,checked,rules,round,recovery,missing,notAsked,findRetests,update},signal);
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

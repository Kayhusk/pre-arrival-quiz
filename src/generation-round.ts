import {AppError,config} from './config.ts';
import type {AiClients,ChoiceReply} from './ai-clients.ts';
import {outputSchema} from './generation-request.ts';
import {candidateProblems,wantedProbability} from './generation-checks.ts';
import {toQuestion} from './generation-question.ts';
import {sameRule} from './rule-identity.ts';
import type {GenerationStore} from './generation-store.ts';
import type {CheckedCandidate,GenerationReport} from './generation-types.ts';
import type {askAgain} from './learning.ts';
import {providerCall} from './provider-call.ts';

type RoundContext={clients:AiClients;jobs:GenerationStore;id:string;report:GenerationReport;checked:CheckedCandidate[];rules:{text:string};round:number;
  recovery:()=>{rule:string;reasons:string[]}[];missing:()=>string[];notAsked:()=>ReturnType<typeof askAgain>;findRetests:(signal:AbortSignal)=>Promise<void>;update:()=>void};
export async function runWriterRound({clients,jobs,id,report,checked,rules,round,recovery,missing,notAsked,findRetests,update}:RoundContext,signal:AbortSignal) {

          const recover=recovery();
          const count=round===0?config.generation.candidateCount:Math.max(config.minQuestions-checked.length,missing().length,recover.length,notAsked().length,1)+config.generation.refillExtra;
          const retryRules=notAsked().map(a=>({...a.forWriter,rule:round?`${a.forWriter.rule}-2`:a.forWriter.rule}));
          const writer=await providerCall('writer',report.calls,signal,s=>clients.write(rules.text,count,checked.map(c=>c.candidate.rule),missing(),s,recover,retryRules),value=>{
            const shape=outputSchema.safeParse(value.output);
            if(!shape.success||shape.data.questions.length>count) throw new AppError(502,'writer_form','The writer returned an incomplete or malformed quiz. No unchecked questions were used.');
          });
          update();
          const parsed=outputSchema.safeParse(writer.output);
          if(!parsed.success||parsed.data.questions.length>count) throw new AppError(502,'writer_form','The writer returned an incomplete or malformed quiz. No unchecked questions were used.');
          report.written+=parsed.data.questions.length;
          await jobs.checkpoint(id,report);
          // Bound concurrency, while retaining deterministic candidate order and a complete rejection record.
          const candidates=parsed.data.questions;
          for(let from=0;from<candidates.length;from+=config.generation.judgeConcurrency) {
            const batch=await Promise.all(candidates.slice(from,from+config.generation.judgeConcurrency).map(async candidate=>{
              const reasons=candidateProblems(candidate,rules.text),verdicts:ChoiceReply[]=[];
              if(checked.some(c=>c.candidate.rule===candidate.rule)) reasons.push('This rule is already covered.');
              try {
              if(!reasons.length) {
                for(const option of candidate.options) {
                  const verdict=await providerCall('judge',report.calls,signal,s=>clients.relation(rules.text,candidate.question,option.text,s),value=>{
                    if(wantedProbability(value,'supports')===0&&wantedProbability(value,'contradicts')===0&&wantedProbability(value,'says_nothing')===0) throw new AppError(502,'judge_form','The answer check was malformed.');
                  });
                  verdicts.push(verdict);
                  const wanted=option.right?'supports':'contradicts';
                  if(wantedProbability(verdict,wanted)<config.generation.relationThreshold) reasons.push(`Option ${verdicts.length}: ${wanted} below ${config.generation.relationThreshold}.`);
                }
              }
              if(reasons.length) return {kind:'rejected' as const,candidate,reasons,verdicts};
              const arrivalVerdict=await providerCall('judge',report.calls,signal,s=>clients.about(candidate.sentences,s),value=>{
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
            signal.throwIfAborted();report.accepted=checked.length;update(); await jobs.checkpoint(id,report);
          }
          await findRetests(signal);
}

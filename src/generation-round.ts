import {AppError,config} from './config.ts';
import type {AiClients} from './ai-clients.ts';
import {outputSchema} from './generation-request.ts';
import type {GenerationStore} from './generation-store.ts';
import type {CheckedCandidate,GenerationReport} from './generation-types.ts';
import {checkCandidate} from './generation-validation.ts';
import type {askAgain} from './learning.ts';
import {providerCall} from './provider-call.ts';
import {sameRule} from './rule-identity.ts';
import type {rulesForWriter} from './rule-registry.ts';
import {logged} from './run-log.ts';

export type RoundContext={clients:AiClients;jobs:GenerationStore;id:string;report:GenerationReport;checked:CheckedCandidate[];rules:{text:string};round:number;
  known:ReturnType<typeof rulesForWriter>;recovery:()=>{rule:string;reasons:string[]}[];missing:()=>string[];notAsked:()=>ReturnType<typeof askAgain>;findRetests:(signal:AbortSignal)=>Promise<void>;update:()=>void};

/** Has the writer write once, then checks every question. Only what passes gets into `checked`. */
export async function runWriterRound(context:RoundContext,signal:AbortSignal) {
  const {clients,jobs,id,report,checked,rules,round,known,recovery,missing,notAsked,findRetests,update}=context;
  const recover=recovery(),topics=missing();
  // One question for each topic that has to be asked, with room for a second one, so that a single unclear answer doesn't cost the topic.
  const count=round===0?Math.max(config.generation.candidateCount,topics.length+config.minQuestions)
    :Math.max(config.minQuestions-checked.length,topics.length*2,recover.length,notAsked().length,1)+config.generation.refillExtra;
  const retry=notAsked().map(a=>({...a.forWriter,rule:round?`${a.forWriter.rule}-2`:a.forWriter.rule}));
  report.step='write';update();await jobs.checkpoint(id,report);
  const malformed=()=>new AppError(502,'writer_form','The AI returned an incomplete set of questions.');
  const questions=await logged(id,'write',report.steps,async()=>{
    const reply=await providerCall('writer',report.calls,signal,s=>clients.write(rules.text,count,checked.map(c=>c.candidate.rule),topics,s,recover,retry,known),
      value=>{const shape=outputSchema.safeParse(value.output);if(!shape.success||shape.data.questions.length>count) throw malformed();});
    return outputSchema.parse(reply.output).questions;
  });
  report.written+=questions.length;report.step='check';update();await jobs.checkpoint(id,report);
  await logged(id,'check',report.steps,async()=>{
    // A few at a time, in a fixed order: the same answers always give the same set.
    for(let from=0;from<questions.length;from+=config.generation.judgeConcurrency) {
      const batch=await Promise.all(questions.slice(from,from+config.generation.judgeConcurrency).map(q=>
        checked.some(c=>c.candidate.rule===q.rule)?{kind:'rejected' as const,code:'same_rule' as const,rule:q.rule,reasons:['This rule is already covered.'],candidate:q}
          :checkCandidate(clients,report.calls,rules.text,q,signal)));
      for(const entry of batch) {
        if(entry.kind==='rejected') {const {kind:_,...rejection}=entry;report.rejections.push(rejection);continue;}
        const {kind:_,...passed}=entry;
        if(checked.some(c=>sameRule(c.question,passed.question,rules.text))) report.rejections.push({code:'same_rule',rule:passed.candidate.rule,reasons:['Asks about the same rule.'],candidate:passed.candidate,verdicts:passed.verdicts});
        else checked.push(passed);
      }
      signal.throwIfAborted();report.accepted=checked.length;update();await jobs.checkpoint(id,report);
    }
    await findRetests(signal);
  });
}

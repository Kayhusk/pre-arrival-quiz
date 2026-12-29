import {randomInt} from 'node:crypto';
import type {Candidate} from './generation-request.ts';
import type {Question} from './model.ts';
export function toQuestion(candidate:Candidate,beforeArrival:boolean):Question {
  const shuffled=candidate.options.slice();
  for(let i=shuffled.length-1;i>0;i--) {const j=randomInt(i+1);[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
  return {id:candidate.rule,ruleId:candidate.rule,prompt:candidate.question,section:candidate.section,condition:candidate.applies,beforeArrival,everyone:candidate.everyone,
    options:shuffled.map((o,i)=>({id:String.fromCharCode(97+i),text:o.text,quote:o.quote})),correctOptionIds:shuffled.flatMap((o,i)=>o.right?[String.fromCharCode(97+i)]:[]),
    quotes:candidate.sentences,topics:candidate.topics,consequences:candidate.consequences};
}

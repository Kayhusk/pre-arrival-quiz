import {readFileSync} from 'node:fs';
import {config} from './config.ts';
export type TrustLabel={id:string;question:string;option:string;marked:'right'|'wrong';truth:'supports'|'contradicts'|'says nothing';sentence:string;mistake:string|null};
export type TrustAnswer=TrustLabel&{house:string;mode:string;choice:string;probabilities:Record<string,number>;cost?:number;ms?:number};
export function labelledSet(house:string):TrustLabel[] {
  const value=JSON.parse(readFileSync(`fixtures/trust/${house}.json`,'utf8')) as TrustLabel[];
  if(!Array.isArray(value)||value.some(v=>!v.id||!v.question||!v.option||!['right','wrong'].includes(v.marked)||!['supports','contradicts','says nothing'].includes(v.truth))||new Set(value.map(v=>v.id)).size!==value.length) throw new Error('Invalid labelled trust set.');
  return value;
}
export function trustRow(house:string,labels:TrustLabel[],answers:TrustAnswer[],mode:string) {
  let good=0,lost=0,bad=0,caught=0,errors=0,cost=0;
  for(const label of labels) {
    const response=answers.find(a=>a.house===house&&a.mode===mode&&a.id===label.id);
    if(!response||response.question!==label.question||response.option!==label.option||response.marked!==label.marked||response.truth!==label.truth) throw new Error(`Missing or mismatched recorded response for ${house}/${label.id}/${mode}.`);
    const wanted=label.marked==='right'?'supports':'contradicts',probability=response.probabilities[wanted];
    const keep=Number.isFinite(probability)&&probability>=config.generation.relationThreshold;
    if(response.choice==='error') errors++;
    if(label.truth===wanted) {good++;if(!keep) lost++;} else {bad++;if(!keep) caught++;}
    if(typeof response.cost==='number') cost+=response.cost;
  }
  return {house,context:mode,good,goodLost:lost,planted:bad,plantedCaught:caught,errors,reportedUsd:Number(cost.toFixed(6))};
}

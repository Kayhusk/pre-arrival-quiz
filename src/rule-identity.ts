import type {Question,Quiz} from './model.ts';
import {normalizeQuote,sourceHash} from './quizzes.ts';
import {wholeSourceSentences} from './source-sentences.ts';

const flat=(s:string)=>normalizeQuote(s).toLowerCase();
export function support(question:Question,page:string) {
  const sentences=wholeSourceSentences(page),out=new Set<string>();
  for(const option of question.options.filter(o=>question.correctOptionIds.includes(o.id))) {
    const matches=sentences.filter(s=>flat(s).includes(flat(option.quote)));
    for(const sentence of matches.length?matches:[option.quote]) out.add(flat(sentence));
  }
  return out;
}
export function sameRule(a:Question,b:Question,page:string) {
  if(a.id===b.id) return true;
  const right=support(a,page);
  return [...support(b,page)].some(sentence=>right.has(sentence));
}

/** Reuse the strongest shared right-answer evidence first, then the writer's old name. */
export function assignRuleIds(questions:Question[],page:string,previous:Quiz[]):Question[] {
  const rules=new Map<string,{sentences:Set<string>;names:Set<string>}>();
  for(const quiz of previous) for(const question of quiz.questions) {
    const rule=rules.get(question.ruleId)??{sentences:new Set<string>(),names:new Set<string>()};
    for(const sentence of support(question,quiz.rulesText)) rule.sentences.add(sentence);
    rule.names.add(question.id);rule.names.add(question.ruleId);rules.set(question.ruleId,rule);
  }
  const signatures=questions.map(q=>support(q,page)),assigned=new Map<number,string>(),used=new Set<string>();
  const edges=questions.flatMap((q,i)=>[...rules.entries()].map(([id,rule],order)=>({i,id,order,shared:[...signatures[i]].filter(s=>rule.sentences.has(s)).length}))).filter(e=>e.shared>0).sort((a,b)=>b.shared-a.shared||a.order-b.order||a.i-b.i);
  for(const edge of edges) if(!assigned.has(edge.i)&&!used.has(edge.id)) {assigned.set(edge.i,edge.id);used.add(edge.id);}
  for(let i=0;i<questions.length;i++) if(!assigned.has(i)) {
    const old=[...rules.entries()].find(([id,rule])=>!used.has(id)&&rule.names.has(questions[i].id));
    if(old) {assigned.set(i,old[0]);used.add(old[0]);}
  }
  return questions.map((question,i)=>{
    let id=assigned.get(i);
    if(!id) {
      id=question.ruleId;
      if(used.has(id)||rules.has(id)) id+=`-${sourceHash([...signatures[i]].sort().join('\n')).slice(0,12)}`;
      while(used.has(id)) id+='-new';
      used.add(id);
    }
    return {...question,ruleId:id};
  });
}

import { readFileSync } from 'node:fs';
import { config, getBuilding } from './config.ts';
import { dayInZone, addDays } from './dates.ts';
import { recordedQuizzes } from './quizzes.ts';
import type { Arrival, Attempt, DeskRow } from './model.ts';

type Demo = {buildingId:string;name:string;days:number;notTaken?:boolean;changes?:Record<string,'wrong'|'partial'|'unsure'>;state?:'sent'|'settled'};
const guests: Demo[] = JSON.parse(readFileSync('fixtures/demo-guests.json','utf8'));
export async function seedDemo(base: string, code = '', now = new Date()) {
  const url=new URL(base);
  if(url.pathname!=='/'||url.search||url.hash||url.username||url.password) throw new Error('Use only the app origin.');
  const headers: Record<string,string>={'content-type':'application/json'};
  if(code) headers.authorization='Basic '+Buffer.from('demo:'+code).toString('base64');
  async function call<T>(path:string,body?:unknown,method=body===undefined?'GET':'POST'):Promise<T> {
    const response=await fetch(url.origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(config.demoTimeoutMs)});
    if(!response.ok) throw new Error(`Demo request failed with HTTP ${response.status}; existing bookings were preserved.`);
    return await response.json() as T;
  }
  const existing=new Map<string,DeskRow[]>();
  for(const id of new Set(guests.map(g=>g.buildingId))) existing.set(id,(await call<{arrivals:DeskRow[]}>(`/api/desk?buildingId=${id}`)).arrivals);
  const quizzes=recordedQuizzes(); let created=0,skipped=0;
  for(const guest of guests) {
    const arrivalDate=addDays(dayInZone(getBuilding(guest.buildingId).timeZone,now),guest.days);
    if(existing.get(guest.buildingId)!.some(r=>r.arrival.guestName===guest.name&&r.arrival.arrivalDate===arrivalDate)){skipped++;continue;}
    const quiz=quizzes.find(q=>q.buildingId===guest.buildingId); if(!quiz) throw new Error('A building has no checked recorded quiz.');
    const arrival=await call<Arrival>('/api/arrivals',{buildingId:guest.buildingId,guestName:guest.name,arrivalDate});
    created++;
    if(guest.notTaken) continue;
    const root=`/api/guest/${arrival.token}/attempts`;
    let attempt=(await call<{attempt:Attempt}>(root,{})).attempt;
    if(attempt.quizId!==quiz.id) throw new Error('The app and local recorded quiz versions differ. Use the matching repository.');
    const answers=Object.fromEntries(quiz.questions.map(q=>{
      const change=guest.changes?.[q.id];
      const wrong=q.options.find(o=>!q.correctOptionIds.includes(o.id))!;
      return [q.id,{optionIds:change==='wrong'?[wrong.id]:change==='partial'?q.correctOptionIds.slice(0,1):q.correctOptionIds,unsure:change==='unsure'}];
    }));
    attempt=(await call<{attempt:Attempt}>(root+'/'+attempt.id,{revision:attempt.revision,answers},'PATCH')).attempt;
    await call(root+'/'+attempt.id+'/submit',{revision:attempt.revision,confirmUnanswered:true});
    if(guest.state) await call(`/api/desk/${arrival.id}/actions`,{attemptId:attempt.id,action:guest.state,initials:'',revision:0});
  }
  return {created,skipped};
}

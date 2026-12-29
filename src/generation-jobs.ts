import {waitUntil} from '@vercel/functions';
import {AppError,config} from './config.ts';
import type {QuizGeneration} from './generation.ts';
import {GenerationStore} from './generation-store.ts';
import {idempotent,joinedDatabase,type RequestIdentity} from './idempotency.ts';
import {bounded} from './deadline.ts';
import {failure,logLine} from './run-log.ts';

/** Reserve once and return immediately. The engine has one path, with the same stored run ID. */
export async function startGeneration(g:QuizGeneration,buildingId:string,identity:RequestIdentity,keepRunning?:(work:Promise<unknown>)=>void) {
  let created=false;
  const id=await idempotent(g.jobs.db,identity,{buildingId},async tx=>{
    if(!g.ready()) throw new AppError(503,'recorded_mode',g.unavailableReason());
    const id=await new GenerationStore(joinedDatabase(tx),g.jobs.now,g.jobs.online).reserve(buildingId);
    created=true;return id;
  });
  if(created) {
    const work=Promise.resolve().then(()=>g.make(buildingId,id)).catch(async error=>{
      logLine({run:id,step:'background',ok:false,...failure(error)});
      const run=await g.jobs.get(id);
      if(run?.status==='running') await g.jobs.finish(id,{error:'generation_failed',message:'The run stopped. Your current questions are unchanged.'});
    });
    if(keepRunning) keepRunning(work);else if(g.jobs.online) waitUntil(work);else void work;
  }
  return (await g.jobs.get(id))!;
}

export async function promoteGeneration(g:QuizGeneration,buildingId:string,runId:string,identity:RequestIdentity) {
  const run=await g.jobs.get(runId);
  if(!run||run.buildingId!==buildingId) throw new AppError(404,'draft_unavailable','Those questions are not waiting for this building.');
  // No network call is held inside the short activation transaction.
  const fresh=await bounded(signal=>g.source.refresh(buildingId,signal),config.generation.sourceTimeoutMs);
  return idempotent(g.jobs.db,identity,{buildingId,runId},async tx=>{
    if(fresh.cached||fresh.hash!==run.rulesHash) throw new AppError(409,'rules_changed','The rules changed or cannot be read. These questions were not used.');
    return new GenerationStore(joinedDatabase(tx),g.jobs.now,g.jobs.online).useDraft(runId);
  });
}

export function attachGenerationJobs(g:QuizGeneration) {
  return Object.assign(g,{start:(buildingId:string,identity:RequestIdentity)=>startGeneration(g,buildingId,identity),promote:(buildingId:string,runId:string,identity:RequestIdentity)=>promoteGeneration(g,buildingId,runId,identity)});
}

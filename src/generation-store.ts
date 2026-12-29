import {randomUUID} from 'node:crypto';
import {AppError,config,getBuilding} from './config.ts';
import {dayInZone} from './dates.ts';
import type {Database} from './database.ts';
import type {Quiz} from './model.ts';
import {validateQuiz} from './quizzes.ts';

export type GenerationRun={id:string;buildingId:string;startedAt:string;finishedAt:string|null;status:'running'|'active'|'failed'|'expired';rulesHash:string|null;quizId:string|null;report:Record<string,unknown>};
const columns=`id,building_id AS "buildingId",started_at::text AS "startedAt",finished_at::text AS "finishedAt",status,rules_hash AS "rulesHash",quiz_id AS "quizId",report`;
type Lock={run_id:string;started_at:string;expires_at:string};
export class GenerationStore {
  db:Database; now:()=>Date; online:boolean;
  constructor(db:Database,now=()=>new Date(),online=false) {this.db=db;this.now=now;this.online=online;}
  async reserve(buildingId:string) {
    const building=getBuilding(buildingId), stamp=this.now(),id=randomUUID();
    if(this.online&&(!Number.isSafeInteger(config.hostedDailyQuizLimit)||config.hostedDailyQuizLimit<=0)) throw new AppError(503,'hosted_limit_required','Online quiz-making needs its daily spending limit in settings. No AI call was made.');
    const expires=new Date(stamp.getTime()+config.generation.totalTimeoutMs+config.generation.leaseGraceMs).toISOString();
    await this.db.transaction(async tx=>{
      await tx.query(`INSERT INTO generation_runs(id,building_id,started_at,status) VALUES ($1,$2,$3,'running')`,[id,buildingId,stamp.toISOString()]);
      await tx.query(`INSERT INTO generation_locks(building_id,run_id,started_at,expires_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[buildingId,id,stamp.toISOString(),expires]);
      const lock=(await tx.query<Lock>('SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1 FOR UPDATE',[buildingId])).rows[0];
      if(lock.run_id!==id&&Date.parse(lock.expires_at)>stamp.getTime()) throw new AppError(409,'generation_busy',`A quiz is being made since ${new Date(lock.started_at).toISOString()}. Please wait.`);
      if(lock.run_id!==id) {
        await tx.query(`UPDATE generation_runs SET status='expired',finished_at=$2 WHERE id=$1 AND status='running'`,[lock.run_id,stamp.toISOString()]);
        await tx.query('UPDATE generation_locks SET run_id=$2,started_at=$3,expires_at=$4 WHERE building_id=$1',[buildingId,id,stamp.toISOString(),expires]);
      }
      const budget=await tx.query(`INSERT INTO generation_budgets(building_id,day,used) VALUES ($1,$2,1)
        ON CONFLICT(building_id,day) DO UPDATE SET used=generation_budgets.used+1 WHERE generation_budgets.used<$3 RETURNING used`,[buildingId,dayInZone(building.timeZone,stamp),config.generation.dailyLimit]);
      if(!budget.rows.length) throw new AppError(429,'generation_limit','This building has reached its daily quiz-making limit. Its checked quiz stays available.');
      if(this.online) {
        const global=await tx.query(`INSERT INTO hosted_generation_budgets(day,used) VALUES ($1,1)
          ON CONFLICT(day) DO UPDATE SET used=hosted_generation_budgets.used+1 WHERE hosted_generation_budgets.used<$2 RETURNING used`,[stamp.toISOString().slice(0,10),config.hostedDailyQuizLimit]);
        if(!global.rows.length) throw new AppError(429,'hosted_generation_limit','The online demo has reached its daily quiz-making limit across all buildings. Its checked quizzes stay available.');
      }
    });
    return id;
  }
  async checkpoint(id:string,report:Record<string,unknown>,hash?:string) {
    await this.db.query(`UPDATE generation_runs SET report=$2,rules_hash=COALESCE($3,rules_hash) WHERE id=$1 AND status='running'`,[id,JSON.stringify(report),hash??null]);
  }
  async finish(id:string,report:Record<string,unknown>,quiz?:Quiz) {
    if(quiz) validateQuiz(quiz);
    await this.db.transaction(async tx=>{
      const row=(await tx.query<{building_id:string}>('SELECT building_id FROM generation_runs WHERE id=$1',[id])).rows[0];
      if(!row) throw new Error('Generation run is missing.');
      const lock=(await tx.query<Lock>('SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1 FOR UPDATE',[row.building_id])).rows[0];
      if(quiz&&(!lock||lock.run_id!==id||Date.parse(lock.started_at)+config.generation.totalTimeoutMs<=this.now().getTime())) throw new AppError(409,'generation_expired','This quiz-making job expired. No new quiz was activated.');
      if(quiz) {
        if(quiz.buildingId!==row.building_id) throw new Error('Quiz belongs to another building.');
        await tx.query('INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4)',[quiz.id,quiz.buildingId,quiz.rulesHash,JSON.stringify(quiz)]);
        await tx.query('INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2) ON CONFLICT(building_id) DO UPDATE SET quiz_id=$2',[quiz.buildingId,quiz.id]);
      }
      await tx.query(`UPDATE generation_runs SET status=$2,finished_at=$3,report=$4,quiz_id=$5 WHERE id=$1 AND status='running'`,[id,quiz?'active':'failed',this.now().toISOString(),JSON.stringify(report),quiz?.id??null]);
      await tx.query('DELETE FROM generation_locks WHERE building_id=$1 AND run_id=$2',[row.building_id,id]);
    });
  }
  async latest(buildingId:string):Promise<GenerationRun|null> {
    getBuilding(buildingId);
    const result=await this.db.query<GenerationRun>(`SELECT ${columns} FROM generation_runs WHERE building_id=$1 ORDER BY started_at DESC,id DESC LIMIT 1`,[buildingId]);
    const run=result.rows[0];
    if(run?.status==='running') {
      const lock=(await this.db.query<Lock>('SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1',[buildingId])).rows[0];
      if(!lock||lock.run_id!==run.id||Date.parse(lock.expires_at)<=this.now().getTime()) return {...run,status:'expired'};
    }
    return run??null;
  }
}

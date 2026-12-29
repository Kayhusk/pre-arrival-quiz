import { AppError, config, getBuilding } from './config.ts';
import type { Database } from './database.ts';
import { sourceHash } from './rules.ts';
import { bounded } from './deadline.ts';

export type RulesState = {text:string;hash:string;cached:boolean;recordedAt:string|null;failedSince?:string|null;allowCached?:boolean};
type SourceRow={source_url:string;rules_text:string|null;rules_hash:string|null;checked_at:string|null;failed_since:string|null};

export async function fetchMarkdown(address: string, signal: AbortSignal, fetcher: typeof fetch=fetch, headers: Record<string,string>={}) {
  // Only the owner's configured address is fetched. Redirects cannot carry access codes elsewhere.
  const response=await fetcher(address,{signal,redirect:'error',headers:{accept:'text/markdown, text/plain',...headers}});
  if(response.status!==200) throw new AppError(502,'rules_fetch_failed','The rules address did not return a rules page.');
  const type=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
  if(!['text/markdown','text/plain','text/x-markdown'].includes(type)) throw new AppError(502,'rules_format','The rules address must return Markdown or plain text.');
  const declared=Number(response.headers.get('content-length'));
  if(declared>config.generation.sourceLimitBytes) { await response.body?.cancel(); throw new AppError(502,'rules_too_large','The rules page is too large.'); }
  const chunks:Uint8Array[]=[]; let size=0;
  if(response.body) {
    const reader=response.body.getReader();
    try { while(true) { const {value,done}=await reader.read(); if(done) break; size+=value.byteLength; if(size>config.generation.sourceLimitBytes) throw new AppError(502,'rules_too_large','The rules page is too large.'); chunks.push(value); } }
    finally { await reader.cancel(); reader.releaseLock(); }
  }
  let text:string;
  try { text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)); }
  catch { throw new AppError(502,'rules_encoding','The rules page must use UTF-8.'); }
  if(!text.trim()||text.includes('\0')||/<\s*(!doctype|html|head|body)\b/i.test(text)) throw new AppError(502,'rules_format','The rules address returned an empty page or HTML instead of Markdown.');
  return text;
}

export class RuleSource {
  db:Database; origin:string; fetcher:typeof fetch; now:()=>Date; authorization?:string;
  constructor(db:Database,origin:string,options:{fetcher?:typeof fetch;now?:()=>Date;accessCode?:string}={}) {
    this.db=db;this.origin=origin;this.fetcher=options.fetcher??fetch;this.now=options.now??(()=>new Date());
    if(options.accessCode) this.authorization='Basic '+Buffer.from('demo:'+options.accessCode).toString('base64');
  }
  async refresh(buildingId:string,signal?:AbortSignal):Promise<RulesState> {
    const building=getBuilding(buildingId), address=new URL(building.rulesUrl,this.origin);
    const stamp=this.now().toISOString();
    try {
      const text=await bounded(s=>fetchMarkdown(address.href,s,this.fetcher,
        address.origin===this.origin&&this.authorization?{authorization:this.authorization}:{}),config.generation.sourceTimeoutMs,signal);
      const hash=sourceHash(text);
      await this.db.query(`INSERT INTO rule_sources(building_id,source_url,rules_text,rules_hash,checked_at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT(building_id) DO UPDATE SET source_url=$2,rules_text=$3,rules_hash=$4,checked_at=$5,failed_since=NULL,last_error=NULL`,[buildingId,building.rulesUrl,text,hash,stamp]);
      return {text,hash,cached:false,recordedAt:stamp};
    } catch(error) {
      const code=error instanceof AppError?error.code:'rules_unreachable';
      await this.db.query(`INSERT INTO rule_sources(building_id,source_url,failed_since,last_error) VALUES ($1,$2,$3,$4)
        ON CONFLICT(building_id) DO UPDATE SET failed_since=COALESCE(rule_sources.failed_since,$3),last_error=$4`,[buildingId,building.rulesUrl,stamp,code]);
      const row=(await this.db.query<SourceRow>('SELECT source_url,rules_text,rules_hash,checked_at::text,failed_since::text FROM rule_sources WHERE building_id=$1',[buildingId])).rows[0];
      if(row.rules_text!==null&&row.rules_hash&&row.source_url===building.rulesUrl) return {text:row.rules_text,hash:row.rules_hash,cached:true,recordedAt:row.checked_at,failedSince:row.failed_since,allowCached:true};
      // A checked quiz is also a source snapshot. It may keep serving while its address is down.
      const previous=(await this.db.query<{definition:{rulesText:string;rulesHash:string;recordedAt:string}}>(`SELECT q.definition FROM quiz_versions q JOIN current_quizzes c ON c.quiz_id=q.id WHERE c.building_id=$1`,[buildingId])).rows[0]?.definition;
      if(previous) return {text:previous.rulesText,hash:previous.rulesHash,cached:true,recordedAt:previous.recordedAt,failedSince:row.failed_since,allowCached:true};
      throw new AppError(502,code,'The rules address is unavailable, and no checked rules have been saved.');
    }
  }
}

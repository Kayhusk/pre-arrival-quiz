import {config} from './config.ts';
import {noUsage,type Usage} from './ai-clients.ts';
import {bounded} from './deadline.ts';

export type CallRecord={service:'writer'|'judge';model:string;usage:Usage;attempt:number;stopReason?:string|null;error?:{name:string;status?:number;code?:string}};
/** Keep provider diagnostics useful without retaining messages, request bodies or credentials. */
export function callFailure(error:unknown) {
  const e=error as {constructor?:{name?:string};status?:unknown;code?:unknown;cause?:{code?:unknown}}|null;
  const name=e?.constructor?.name;
  const code=e?.cause?.code??e?.code;
  return {name:typeof name==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)?name:'Error',
    ...(typeof e?.status==='number'&&Number.isInteger(e.status)?{status:e.status}:{}),
    ...(typeof code==='string'&&['ECONNRESET','ETIMEDOUT','ECONNREFUSED','EPIPE','ENOTFOUND','generation_timeout','writer_form','judge_form'].includes(code)?{code}:{})};
}
export async function providerCall<T extends {model:string;usage:Usage;stopReason?:string|null}>(
  service:'writer'|'judge',calls:CallRecord[],parent:AbortSignal,work:(signal:AbortSignal)=>Promise<T>,validate:(value:T)=>void=()=>{},
):Promise<T> {
  const attempts=service==='writer'?config.generation.writerAttempts:config.generation.judgeAttempts;
  for(let attempt=1;;attempt++) {
    parent.throwIfAborted();
    const call:CallRecord={service,model:service==='writer'?config.generation.writerModel:config.generation.judgeModel,usage:noUsage,attempt};calls.push(call);
    try {
      const value=await bounded(work,service==='writer'?config.generation.writerTimeoutMs:config.generation.judgeTimeoutMs,parent);
      call.model=value.model;call.usage=value.usage;call.stopReason=value.stopReason;
      validate(value);return value;
    } catch(error) {call.error=callFailure(error);if(parent.aborted||attempt>=attempts) throw error;}
  }
}

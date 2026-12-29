import { AppError } from './config.ts';

/** The race enforces a deadline even when an injected client ignores its abort signal. */
export async function bounded<T>(work: (signal: AbortSignal)=>Promise<T>, timeoutMs: number, parent?: AbortSignal): Promise<T> {
  const controller=new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: ()=>void=()=>{};
  const aborted=new Promise<never>((_,reject)=>{
    stop=()=>{ controller.abort(); reject(new AppError(504,'generation_timeout','The time limit was reached. No unchecked quiz was used.')); };
    timer=setTimeout(stop,timeoutMs);
    if(parent?.aborted) stop(); else parent?.addEventListener('abort',stop,{once:true});
  });
  try { return await Promise.race([aborted,controller.signal.aborted?aborted:work(controller.signal)]); }
  finally { clearTimeout(timer); parent?.removeEventListener('abort',stop); controller.abort(); }
}

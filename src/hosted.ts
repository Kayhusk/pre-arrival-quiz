import type { IncomingMessage, ServerResponse } from 'node:http';
import { allowDemo } from './access.ts';
import { handler } from './http.ts';
import type { Store } from './store.ts';
import {config} from './config.ts';

export function hostedHandler(store: Store, origin: string, code: string, mode=config.hostedAccess) {
  return protectedHandler(async()=>store,origin,code,mode);
}

export function protectedHandler(load:()=>Promise<Store>,origin:string,code:string,mode=config.hostedAccess) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    if (mode==='open'||allowDemo(req,res,code)) await handler(await load(),origin)(req,res);
  };
}

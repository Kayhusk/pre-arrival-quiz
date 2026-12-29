import type { IncomingMessage, ServerResponse } from 'node:http';
import { allowDemo } from './access.ts';
import { handler } from './http.ts';
import type { Store } from './store.ts';

export function hostedHandler(store: Store, origin: string, code: string) {
  return protectedHandler(async()=>store,origin,code);
}

export function protectedHandler(load:()=>Promise<Store>,origin:string,code:string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (allowDemo(req,res,code)) await handler(await load(),origin)(req,res);
  };
}

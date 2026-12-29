import type { IncomingMessage, ServerResponse } from 'node:http';
import { allowDemo } from './access.ts';
import { handler } from './http.ts';
import type { Store } from './store.ts';

export function hostedHandler(store: Store, origin: string, code: string) {
  const serve = handler(store,origin);
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (allowDemo(req,res,code)) await serve(req,res);
  };
}

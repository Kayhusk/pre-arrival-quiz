import type { IncomingMessage, ServerResponse } from 'node:http';
import { attachDatabasePool } from '@vercel/functions';
import { PostgresDatabase } from '../src/postgres.ts';
import { Store } from '../src/store.ts';
import { protectedHandler } from '../src/hosted.ts';
import { hostedOrigins, requestOrigin } from '../src/origins.ts';
import { retryingApplication } from '../src/retry.ts';
import { enableLive } from '../src/live.ts';
import {config} from '../src/config.ts';

const accessCode = process.env.DEMO_ACCESS_CODE;
const connection = process.env.DATABASE_URL;
const application = retryingApplication(async () => {
  if ((config.hostedAccess==='code'&&!accessCode) || !connection) throw new Error('Hosted configuration is incomplete.');
  const database = new PostgresDatabase(connection);
  attachDatabasePool(database.pool);
  const store = new Store(database);
  return store.init(undefined,{migrations:false}).then(()=>{
    if(!process.env.VERCEL_URL) throw new Error('Deployment address is missing.');
    enableLive(store,process.env.APP_ORIGIN??`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL??process.env.VERCEL_URL}`);
    return store;
  }).catch(async error=>{ await store.close(); throw error; });
});

export default async function entry(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  try {
    const origin = requestOrigin(req.headers.host,hostedOrigins(process.env));
    if (!origin) { res.writeHead(421,{'Cache-Control':'no-store'}); res.end('This host does not serve this demo.'); return; }
    await protectedHandler(application,origin,accessCode??'')(req,res);
  } catch {
    // Neither driver error text nor environment values belong in responses or logs.
    res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
    res.end('The demo is not ready. Please contact its owner.');
  }
}

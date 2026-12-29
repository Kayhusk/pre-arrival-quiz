import type { IncomingMessage, ServerResponse } from 'node:http';
import { attachDatabasePool } from '@vercel/functions';
import { PostgresDatabase } from '../src/postgres.ts';
import { Store } from '../src/store.ts';
import { hostedHandler } from '../src/hosted.ts';

const origin = process.env.APP_ORIGIN;
const accessCode = process.env.DEMO_ACCESS_CODE;
const connection = process.env.DATABASE_URL;
let ready: Promise<ReturnType<typeof hostedHandler>> | undefined;
function application() {
  if (!origin || !accessCode || !connection) throw new Error('Hosted configuration is incomplete.');
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw new Error('APP_ORIGIN must be the exact HTTPS origin.');
  const database = new PostgresDatabase(connection);
  attachDatabasePool(database.pool);
  const store = new Store(database);
  return store.init(undefined,{migrations:false}).then(()=>hostedHandler(store,origin,accessCode)).catch(async error=>{ await store.close(); throw error; });
}

export default async function entry(req: IncomingMessage, res: ServerResponse) {
  try {
    ready ??= application();
    await (await ready)(req,res);
  } catch {
    // Neither driver error text nor environment values belong in responses or logs.
    res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
    res.end('The demo is not ready. Please contact its owner.');
  }
}

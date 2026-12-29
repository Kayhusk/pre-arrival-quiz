import { createServer } from 'node:http';
import { config } from './config.ts';
import { Store } from './store.ts';
import { handler } from './http.ts';
import { openDatabase } from './open-database.ts';

const host = process.env.HOST ?? config.host;
const port = Number(process.env.PORT ?? config.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a valid local port.');
const { db, kind } = await openDatabase();
const store = new Store(db);
await store.init(undefined, { migrations: kind === 'pglite' });
const server = createServer(handler(store, `http://${host}:${port}`));
server.listen(port, host, () => console.log(`Recorded quiz demo: http://${host}:${port}`));
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close(async () => { await store.close(); });
  server.closeIdleConnections();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

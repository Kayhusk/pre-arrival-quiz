import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { config } from './config.ts';
import { Store } from './store.ts';
import { handler } from './http.ts';

const host = process.env.HOST ?? config.host;
const port = Number(process.env.PORT ?? config.port);
const dataDir = process.env.PENTICE_DATA_DIR ?? config.dataDir;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a valid local port.');
await mkdir(dataDir, { recursive: true });
const store = new Store(dataDir);
await store.init();
const server = createServer(handler(store, `http://${host}:${port}`));
server.listen(port, host, () => console.log(`Pentice recorded PoC: http://${host}:${port}`));
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close(async () => { await store.close(); });
  server.closeIdleConnections();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

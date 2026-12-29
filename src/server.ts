import { createServer } from "node:http";
import { localRuntime } from "./runtime.ts";
import { Store } from "./store.ts";
import { localHandler } from "./hosted.ts";
import { openDatabase } from "./open-database.ts";
import { enableLive } from "./live.ts";

const { host, port } = localRuntime();
const { db, kind } = await openDatabase();
const store = new Store(db);
await store.init(undefined, { migrations: kind === "pglite" });
enableLive(store, `http://${host}:${port}`);
const server = createServer(localHandler(store, `http://${host}:${port}`));
server.listen(port, host, () => console.log(`Pre-arrival quiz: http://${host}:${port}`));
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close(async () => {
    await store.close();
  });
  server.closeIdleConnections();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

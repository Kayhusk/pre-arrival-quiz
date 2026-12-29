import type { IncomingMessage, ServerResponse } from "node:http";
import { attachDatabasePool } from "@vercel/functions";
import { PostgresDatabase } from "../src/postgres.ts";
import { Store } from "../src/store.ts";
import { protectedHandler } from "../src/hosted.ts";
import { hostedOrigins, requestOrigin } from "../src/origins.ts";
import { retryingApplication } from "../src/retry.ts";
import { enableLive } from "../src/live.ts";
import { staffCodes } from "../src/roles.ts";
import { becauseOf, watched } from "../src/request-log.ts";

const codes = staffCodes();
const connection = process.env.DATABASE_URL;
const application = retryingApplication(async () => {
  if (!connection) throw new Error("Hosted configuration is incomplete.");
  const database = new PostgresDatabase(connection);
  attachDatabasePool(database.pool);
  const store = new Store(database);
  return store
    .init(undefined, { migrations: false })
    .then(() => {
      if (!process.env.VERCEL_URL) throw new Error("Deployment address is missing.");
      enableLive(
        store,
        process.env.APP_ORIGIN ?? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL}`,
      );
      return store;
    })
    .catch(async (error) => {
      await store.close();
      throw error;
    });
});

export default (req: IncomingMessage, res: ServerResponse) => watched(req, res, () => entry(req, res));
async function entry(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  try {
    const origin = requestOrigin(req.headers.host, hostedOrigins(process.env));
    if (!origin) {
      res.writeHead(421, { "Cache-Control": "no-store" });
      res.end("This address doesn't work. Please use the link you were sent.");
      return;
    }
    await protectedHandler(application, origin, codes)(req, res);
  } catch (error) {
    // Neither driver error text nor environment values belong in responses or logs: the log gets the kind of error and where it came from.
    becauseOf(res, error);
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("This page isn't working right now. Please try again in a few minutes.");
  }
}

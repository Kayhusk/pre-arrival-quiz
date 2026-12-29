import type { IncomingMessage, ServerResponse } from "node:http";
import { config, getBuilding } from "./config.ts";
import { Store } from "./store.ts";
import { readRules } from "./rules.ts";
import { publicGenerationRun } from "./generation-public.ts";
import { startGeneration } from "./generation-jobs.ts";
import { checkedRequestKey } from "./idempotency.ts";

import { json, objectBody } from "./http-common.ts";
import { guestApi } from "./http-guest.ts";
import { deskApi } from "./http-desk.ts";
import { managerApi } from "./http-manager.ts";

export async function apiRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  origin = url.origin,
): Promise<boolean> {
  const path = url.pathname,
    method = req.method === "HEAD" ? "GET" : req.method;
  if (method === "GET" && path === "/api/health") {
    await store.db.query("SELECT 1");
    json(res, { status: "ok", mode: store.generation?.ready() ? "live" : "recorded", database: store.databaseKind });
    return true;
  }
  let liveMatch = /^\/api\/buildings\/([^/]+)\/quizzes$/.exec(path);
  if (liveMatch && store.generation) {
    const id = getBuilding(liveMatch[1]).id;
    if (method === "GET") {
      json(res, { ready: store.generation.ready(), run: publicGenerationRun(await store.generation.jobs.latest(id)) });
      return true;
    }
    if (method === "POST") {
      const data = await objectBody(req);
      const result = await startGeneration(
        store.generation,
        id,
        { key: checkedRequestKey(req.headers["idempotency-key"]), role: "manager", path },
        undefined,
        data,
      );
      json(res, publicGenerationRun(result), 202);
      return true;
    }
  }
  liveMatch = /^\/raw-rules\/([^/]+)$/.exec(path);
  if (method === "GET" && liveMatch) {
    const text = readRules(getBuilding(liveMatch[1]).id);
    res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
    res.end(text);
    return true;
  }
  if (method === "GET" && path === "/api/buildings") {
    json(res, { buildings: config.buildings.map(({ id, name, desk }) => ({ id, name, desk })) });
    return true;
  }
  if (method === "POST" && path === "/api/arrivals") {
    const data = await objectBody(req);
    const arrival = await store.createArrival(
      data as unknown as { buildingId: string; guestName: string; arrivalDate: string },
      { key: checkedRequestKey(req.headers["idempotency-key"]), role: "desk", path },
    );
    json(res, { ...arrival, guestUrl: `/guest/${arrival.token}` }, 201);
    return true;
  }

  if (
    (await guestApi(req, res, url, store, origin)) ||
    (await deskApi(req, res, url, store, origin)) ||
    (await managerApi(req, res, url, store, origin))
  )
    return true;
  return false;
}

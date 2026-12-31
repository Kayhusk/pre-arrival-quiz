import type { IncomingMessage, ServerResponse } from "node:http";
import { AppError, config } from "./config.ts";
import { t } from "./text.ts";
import { Store } from "./store.ts";
import * as views from "./views.ts";

import { bookingLink } from "./home-views.ts";
import { createTrial } from "./trial.ts";
import { installSamples } from "./demo.ts";
import { showLocalNotice } from "./staff-display.ts";
import { html, json, redirect, formBody } from "./http-common.ts";

export async function homeRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  origin = url.origin,
): Promise<boolean> {
  const path = url.pathname,
    method = req.method === "HEAD" ? "GET" : req.method;
  let match: RegExpExecArray | null;
  if (method === "GET" && path === "/") {
    const paused = new Map<string, string>();
    await Promise.all(
      config.buildings.map(async ({ id }) => {
        try {
          await store.availableQuiz(id);
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          if (error.code === "rules_changed") paused.set(id, t("desk.paused.reason"));
          else if (error.code === "quiz_unavailable") paused.set(id, t("desk.noquiz"));
          else throw error;
        }
      }),
    );
    html(res, views.home(showLocalNotice(), url.searchParams.get("trial") === "full", paused));
    return true;
  }
  if (method === "POST" && path === "/try") {
    const data = await formBody(req);
    try {
      const token = await createTrial(
        store,
        data.get("buildingId") ?? "",
        data.get("requestId") ?? "",
        config.demoDailyLimit,
        config.demoGuestNames,
      );
      redirect(res, "/guest/" + encodeURIComponent(token));
    } catch (e) {
      if (e instanceof AppError && e.code === "trial_limit") redirect(res, "/?trial=full");
      else throw e;
    }
    return true;
  }
  if (method === "POST" && path === "/desk/sample-guests") {
    json(res, await installSamples(store));
    return true;
  }
  match = /^\/desk\/links\/([^/]+)$/.exec(path);
  if (method === "GET" && match) {
    const arrival = await store.arrival(match[1]);
    const row = (await store.desk(arrival.buildingId)).find((r) => r.arrival.id === arrival.id);
    if (!row || row.state !== "none" || !row.message) {
      redirect(res, "/desk?building=" + encodeURIComponent(arrival.buildingId));
      return true;
    }
    const message = row.message.replaceAll(/(?<=\s)\/(guest|rules)\//g, `${origin}/$1/`);
    html(res, bookingLink(arrival, message, store.now()));
    return true;
  }
  match = /^\/buildings\/([^/]+)$/.exec(path);
  if (method === "GET" && match) {
    html(res, views.registration(match[1], store.now(), url.searchParams.get("problem") ?? ""));
    return true;
  }
  if (method === "POST" && path === "/arrivals") {
    const data = await formBody(req);
    const buildingId = data.get("buildingId") ?? "";
    try {
      redirect(
        res,
        `/desk/links/${(await store.createArrival({ buildingId, guestName: data.get("guestName") ?? "", arrivalDate: data.get("arrivalDate") ?? "" }, { key: data.get("requestId") ?? "", role: "desk", path })).token}`,
      );
    } catch (error) {
      const problem =
        error instanceof AppError &&
        { invalid_name: "name", invalid_date: "date", arrival_out_of_range: "date" }[error.code];
      if (problem) redirect(res, `/buildings/${buildingId}?problem=${problem}`);
      else throw error;
    }
    return true;
  }

  return false;
}

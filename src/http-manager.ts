import { checkedRequestKey, type RequestIdentity } from "./idempotency.ts";
import { AppError } from "./config.ts";
import { withdraw } from "./withdraw.ts";
import { staffPage } from "./staff-common.ts";
import { t } from "./text.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { config, getBuilding } from "./config.ts";
import { Store } from "./store.ts";
import * as staff from "./staff.ts";
import { generationPanel } from "./generation-view.ts";
import { becauseOf } from "./request-log.ts";
import { editorState, saveRules } from "./managed-rules.ts";
import { rulesEditPage } from "./rules-edit-view.ts";

import { json, html, redirect, formBody, apiBuilding } from "./http-common.ts";

export async function managerRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  _origin = url.origin,
): Promise<boolean> {
  const path = url.pathname,
    method = req.method === "HEAD" ? "GET" : req.method;
  const generation:
    | (NonNullable<Store["generation"]> & {
        start?: (buildingId: string, identity: RequestIdentity) => Promise<unknown>;
        promote?: (buildingId: string, runId: string, identity: RequestIdentity) => Promise<unknown>;
      })
    | undefined = store.generation;
  if (path === "/manager/rules" && method === "GET") {
    const id = getBuilding(url.searchParams.get("building") ?? config.buildings[0].id).id;
    const state = await editorState(store, id, url.searchParams.get("before"));
    state.saved = url.searchParams.get("saved") === state.version;
    html(res, rulesEditPage(id, state, store.now()));
    return true;
  }
  if (path === "/manager/rules" && method === "POST") {
    const data = await formBody(req),
      id = getBuilding(data.get("buildingId") ?? "").id;
    const input = {
      buildingId: id,
      version: data.get("version") ?? "",
      action: data.get("action") ?? "",
      line: data.get("line") ?? "",
      text: data.get("text") ?? "",
      restoreVersion: data.get("restoreVersion") ?? "",
    };
    try {
      const saved = await saveRules(store, input, {
        key: checkedRequestKey(data.get("requestId")),
        role: "manager",
        path,
      });
      redirect(
        res,
        "/manager/rules?building=" + encodeURIComponent(id) + "&saved=" + encodeURIComponent(saved.version) + "#saved",
      );
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      becauseOf(res, error);
      const state = await editorState(store, id);
      state.error = error.code;
      state.draft = { action: input.action, line: input.line, text: input.text };
      html(res, rulesEditPage(id, state, store.now()), error.status);
    }
    return true;
  }
  async function questions(
    id: string,
    notice: { removed?: string; error?: string; removing?: boolean } = {},
    status = 200,
  ) {
    const b = getBuilding(id),
      g = store.generation;
    const [current, run, counts] = await Promise.all([
      store.currentQuiz(id).catch((error) => {
        if (error instanceof AppError && error.code === "quiz_unavailable") return null;
        throw error;
      }),
      g?.jobs.latest(id),
      store.manager(id, { includeDemo: false }),
    ]);
    const panel = generationPanel(
      id,
      g?.ready() ?? false,
      current,
      run ?? null,
      null,
      counts,
      url.searchParams.get("made") === "1",
      notice,
    );
    html(res, staffPage(id, "quizzes", t("questions.title", { building: b.name }), "", panel), status);
    return true;
  }
  if (method === "GET" && path === "/manager") {
    const id = url.searchParams.get("building") ?? config.buildings[0].id;
    const report = await store.manager(id),
      current = await store.currentQuiz(id).catch(() => null);
    html(res, staff.managerPage(id, report, store.now(), current, store.generation?.ready() ?? false));
    return true;
  }
  if (method === "POST" && path === "/manager/remove") {
    const data = await formBody(req),
      value = (name: string) => data.get(name) ?? "";
    const b = getBuilding(value("buildingId"));
    try {
      const next = await withdraw(
        store,
        {
          buildingId: b.id,
          quizId: value("quizId"),
          questionId: value("questionId"),
          reason: value("reason"),
          acknowledge: value("acknowledge") === "1",
        },
        b.mustAsk,
        value("requestId"),
      );
      redirect(
        res,
        "/manager/quizzes?building=" + encodeURIComponent(b.id) + "&removed=" + encodeURIComponent(next.id),
      );
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      becauseOf(res, error);
      return questions(b.id, { error: error.code, removing: true }, error.status);
    }
    return true;
  }
  if (method === "GET" && path === "/manager/quizzes") {
    return questions(url.searchParams.get("building") ?? config.buildings[0].id, {
      removed: url.searchParams.get("removed") ?? undefined,
    });
  }
  if (method === "POST" && (path === "/manager/quizzes" || path === "/manager/use")) {
    const data = await formBody(req),
      id = getBuilding(data.get("buildingId") ?? "").id;
    try {
      const identity = { key: checkedRequestKey(data.get("requestId")), role: "manager", path };
      if (path === "/manager/use" && generation?.promote) {
        await generation.promote(id, data.get("runId") ?? "", identity);
      } else if (path === "/manager/quizzes" && generation?.start) {
        await generation.start(id, identity);
      } else return questions(id, { error: "recorded_mode" }, 503);
      redirect(res, "/manager/quizzes?building=" + encodeURIComponent(id) + "&made=1");
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      becauseOf(res, error);
      if (error.code === "generation_busy") redirect(res, "/manager/quizzes?building=" + encodeURIComponent(id));
      else return questions(id, { error: error.code }, error.status);
    }
    return true;
  }

  return false;
}

export async function managerApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  _origin = url.origin,
): Promise<boolean> {
  const path = url.pathname,
    method = req.method === "HEAD" ? "GET" : req.method;
  if (method === "GET" && path === "/api/manager") {
    json(res, await store.manager(apiBuilding(url)));
    return true;
  }

  return false;
}

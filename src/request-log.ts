import type { IncomingMessage, ServerResponse } from "node:http";
import { AppError } from "./config.ts";
import { failure, logLine } from "./run-log.ts";

const reasons = new WeakMap<ServerResponse, { error?: unknown }>();
/** Remembers why an answer is a refusal, for its line in the log. Whoever turns an error into a page calls this. */
export function becauseOf(res: ServerResponse, error: unknown) {
  const reason = reasons.get(res);
  if (reason) reason.error = error;
}

/** Answers one request and writes one line if that failed, wherever in the app it was refused. Entry points inside each other write one line together. */
export async function watched(req: IncomingMessage, res: ServerResponse, answer: () => Promise<unknown>) {
  if (reasons.has(res)) return void (await answer());
  const reason: { error?: unknown } = {},
    began = performance.now();
  reasons.set(res, reason);
  let broke = false;
  try {
    await answer();
  } catch (error) {
    broke = true;
    reason.error = error;
    throw error;
  } finally {
    if (broke || worthALine(res.statusCode, reason.error))
      logLine({
        step: "request",
        route: routeOf(req.method, req.url ?? "/"),
        ...(res.headersSent && { answered: res.statusCode }),
        ms: Math.round(performance.now() - began),
        ok: false,
        ...("error" in reason && {
          ...failure(reason.error),
          ...(!(reason.error instanceof AppError) && { at: cameFrom(reason.error) }),
        }),
      });
  }
}
/** Somebody who hasn't signed in yet and a scanner looking for pages we never had are no failures. A guest whose link no longer opens is one, and so is a refusal that a friendly page explains. */
const worthALine = (answered: number, error: unknown) =>
  error instanceof AppError ? error.code !== "not_found" : answered >= 400 && answered !== 401 && answered !== 404;

/** Every word our own addresses are made of. Whatever else stands in a path may be a guest's private link, so it never reaches the line. */
const ourWords = new Set(
  "actions answer api arrivals attempts buildings check desk guest health links manager questions quizzes raw-rules remove replies reply rules sample-guests sign-out start stay submit try use".split(
    " ",
  ),
);
/** "GET /guest/:id" */
export const routeOf = (method: string | undefined, address: string) =>
  `${/^[A-Z]{3,7}$/.test(method ?? "") ? method : "?"} /${address
    .split("?")[0]
    .split("/")
    .slice(1, 8)
    .map((part) => (!part || ourWords.has(part) ? part : ":id"))
    .join("/")}`;
/** The first line of our own code an unexpected error came through: a file and a line, nothing the error says. */
export const cameFrom = (error: unknown) =>
  (error instanceof Error ? (error.stack ?? "") : "").match(
    /^\s+at (?:.*[ (/])?((?:src|api)\/[a-z.-]+\.[jt]s:\d+)/m,
  )?.[1];

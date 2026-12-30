import { setTimeout as pause } from "node:timers/promises";
import { AppError, config } from "./config.ts";
import { noUsage, type Usage } from "./ai-clients.ts";
import { bounded, timeLeft } from "./deadline.ts";

export type CallRecord = {
  service: "writer" | "judge";
  model: string;
  usage: Usage;
  attempt: number;
  /** The pause before this attempt. */ waitedMs?: number;
  stopReason?: string | null;
  error?: { name: string; status?: number; code?: string };
};
/** Keep provider diagnostics useful without retaining messages, request bodies or credentials. */
export function callFailure(error: unknown) {
  const e = error as {
    constructor?: { name?: string };
    status?: unknown;
    code?: unknown;
    cause?: { code?: unknown };
  } | null;
  const name = e?.constructor?.name;
  const code = e?.cause?.code ?? e?.code;
  return {
    name: typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "Error",
    ...(typeof e?.status === "number" && Number.isInteger(e.status) ? { status: e.status } : {}),
    ...(typeof code === "string" &&
    // The five signs are PostgreSQL's own number for what went wrong, such as 53300 for too many connections.
    (/^[0-9A-Z]{5}$/.test(code) ||
      [
        "ECONNRESET",
        "ETIMEDOUT",
        "ECONNREFUSED",
        "ENOTFOUND",
        "generation_timeout",
        "writer_form",
        "judge_form",
      ].includes(code))
      ? { code }
      : {}),
  };
}
const passingCodes = ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "generation_timeout"];
const passingTypes = ["overloaded_error", "rate_limit_error", "api_error", "timeout_error"];
/** Can the same call work a moment later? A refusal, a wrong key, a wrong request or an answer in the wrong form can't: a second try would only cost again. */
export function canPass(error: unknown): boolean {
  if (error instanceof AppError) return passingCodes.includes(error.code);
  const { name, status, code } = callFailure(error);
  if (status !== undefined) return status === 408 || status === 429 || status >= 500;
  // An error in the middle of a stream has a type but no HTTP status.
  const type = (error as { error?: { error?: { type?: unknown } } } | null)?.error?.error?.type;
  return (
    (code !== undefined && passingCodes.includes(code)) ||
    (typeof type === "string" && passingTypes.includes(type)) ||
    /^API(Connection|ConnectionTimeout|Timeout)Error$/.test(name)
  );
}
/** The provider's own wish comes first. Otherwise the pause doubles, with chance in it so that parallel checks don't all come back at once. */
export function pauseBefore(attempt: number, error: unknown, now = Date.now(), chance = Math.random()): number {
  const headers = (error as { headers?: unknown } | null)?.headers;
  const asked = headers instanceof Headers ? headers.get("retry-after") : null;
  if (asked) {
    const ms = /^\d+(\.\d+)?$/.test(asked.trim()) ? Number(asked) * 1000 : Date.parse(asked) - now;
    if (Number.isFinite(ms)) return Math.max(0, ms);
  }
  const full = Math.min(config.generation.retryMaxMs, config.generation.retryBaseMs * 2 ** (attempt - 2));
  return Math.round(full / 2 + (chance * full) / 2);
}
export async function providerCall<T extends { model: string; usage: Usage; stopReason?: string | null }>(
  service: "writer" | "judge",
  calls: CallRecord[],
  parent: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
  validate: (value: T) => void = () => {},
): Promise<T> {
  const attempts = service === "writer" ? config.generation.writerAttempts : config.generation.judgeAttempts;
  let waitedMs = 0;
  for (let attempt = 1; ; attempt++) {
    parent.throwIfAborted();
    const call: CallRecord = {
      service,
      model: service === "writer" ? config.generation.writerModel : config.generation.judgeModel,
      usage: noUsage,
      attempt,
      ...(waitedMs && { waitedMs }),
    };
    calls.push(call);
    const began = performance.now();
    try {
      const value = await bounded(
        work,
        service === "writer" ? config.generation.writerTimeoutMs : config.generation.judgeTimeoutMs,
        parent,
      );
      call.model = value.model;
      call.usage = value.usage;
      call.stopReason = value.stopReason;
      validate(value);
      return value;
    } catch (error) {
      call.error = callFailure(error);
      if (parent.aborted || attempt >= attempts || !canPass(error)) throw error;
      waitedMs = pauseBefore(attempt + 1, error);
      // A second try that takes as long as the first one has to fit into what is left.
      if (waitedMs + (performance.now() - began) >= timeLeft(parent)) throw error;
      await pause(waitedMs, undefined, { signal: parent }).catch(() => parent.throwIfAborted());
    }
  }
}

import { AppError } from "./config.ts";
import { callFailure } from "./provider-call.ts";

/** One step of making a quiz, or one failed request. Only these fields are ever written: no names, answers, keys or page text. */
export type StepRecord = { step: string; ms: number; ok: boolean; code?: string; cause?: string; status?: number };
type Line = Partial<StepRecord> & { run?: string; step: string };

let write = (line: string) => console.log(line);
/** For tests: catch the lines instead of printing them. Returns the way back. */
export function logTo(sink: (line: string) => void) {
  const before = write;
  write = sink;
  return () => {
    write = before;
  };
}

export function logLine({ run, step, ms, ok, code, cause, status }: Line) {
  write(
    JSON.stringify({
      time: new Date().toISOString(),
      ...(run && { run }),
      step,
      ...(ms !== undefined && { ms }),
      ...(ok !== undefined && { ok }),
      ...(code && { code }),
      ...(cause && { cause }),
      ...(status && { status }),
    }),
  );
}
/** Our own errors have a code. For all others the kind of error is enough to look for; its message may hold content and stays out. */
export function failure(error: unknown): Pick<StepRecord, "code" | "cause" | "status"> {
  if (error instanceof AppError) return { code: error.code };
  const { name, code, status } = callFailure(error);
  return { code: code ?? "unexpected", cause: name, ...(status && { status }) };
}
/** Runs one step, writes one line about it and keeps it for the manager's page. */
export async function logged<T>(run: string, step: string, kept: StepRecord[], work: () => Promise<T>): Promise<T> {
  const began = performance.now();
  const done = (rest: Omit<StepRecord, "step" | "ms">) => {
    const record = { step, ms: Math.round(performance.now() - began), ...rest };
    kept.push(record);
    logLine({ run, ...record });
  };
  try {
    const value = await work();
    done({ ok: true });
    return value;
  } catch (error) {
    done({ ok: false, ...failure(error) });
    throw error;
  }
}

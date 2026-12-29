import { AppError } from "./config.ts";

const ends = new WeakMap<AbortSignal, number>();
/** What is left of the time budget this signal belongs to. Without one there is no limit. */
export const timeLeft = (signal: AbortSignal) => (ends.get(signal) ?? Infinity) - performance.now();

/** The race enforces a deadline even when an injected client ignores its abort signal. */
export async function bounded<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  // A step inside another one never has more time than the step around it.
  ends.set(
    controller.signal,
    Math.min(performance.now() + timeoutMs, parent ? (ends.get(parent) ?? Infinity) : Infinity),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => {
      controller.abort();
      reject(new AppError(504, "generation_timeout", "The time limit was reached. No unchecked quiz was used."));
    };
    timer = setTimeout(stop, timeoutMs);
    if (parent?.aborted) stop();
    else parent?.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([aborted, controller.signal.aborted ? aborted : work(controller.signal)]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", stop);
    controller.abort();
  }
}

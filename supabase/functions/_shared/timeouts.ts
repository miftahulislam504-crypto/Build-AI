// Time limits for calls to other services (R-07). A call that hangs holds an Edge Function open, and when the
// conversation lock runs out (120 seconds) a second worker may start on the same message. Every call to Gemini,
// the embedding provider, Meta and the email service therefore has its own limit, and a whole AI turn has a
// budget that is shorter than the lock.

/** Wraps a fetch function so each call is cut off after `timeoutMs`. A call that already has a signal keeps it. */
// deno-lint-ignore no-explicit-any
export function withTimeout<F extends (url: string, init?: any) => Promise<any>>(fetchFn: F, timeoutMs: number): F {
  if (!(timeoutMs > 0)) return fetchFn;
  return ((url: string, init?: { signal?: AbortSignal }) =>
    fetchFn(url, { ...(init ?? {}), signal: init?.signal ?? AbortSignal.timeout(timeoutMs) })) as F;
}

export class DeadlineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeadlineError";
  }
}

/** Rejects with a DeadlineError when `promise` takes longer than `ms`. The timer is always cleared. */
export function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(message)), Math.max(ms, 0));
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** A wait with up to `spread` (default 30 percent) added, so workers that failed together do not retry together. */
export function withJitter(ms: number, spread = 0.3, random: () => number = Math.random): number {
  return Math.round(ms * (1 + random() * spread));
}

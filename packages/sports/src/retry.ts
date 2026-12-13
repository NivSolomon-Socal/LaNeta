/**
 * Retry helpers for the calls we make to the odds feed and the model API.
 * Only transient failures are retried (network error, 429, 502, 503, 504);
 * a timeout is not, because a second 10-60 s wait would only make a slow
 * request slower. The wait grows exponentially with jitter and honours the
 * upstream's Retry-After, but never waits longer than `maxDelayMs`: when the
 * upstream asks for more, we stop and report it (the caller sends Retry-After).
 */

export interface RetryOptions {
  /** Extra attempts after the first (0 turns retrying off). */
  retries: number;
  /** First wait (ms); doubles each retry. */
  baseDelayMs: number;
  /** The longest wait we accept (ms). */
  maxDelayMs: number;
  /** Injected in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** 0-1, injected in tests. */
  random?: () => number;
}

export const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** HTTP statuses worth another try. */
export function isTransientStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/** A timeout (AbortSignal.timeout) or an abort is not retried. */
export function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Retry-After in seconds (a number or an HTTP date), or null when absent or invalid. */
export function retryAfterSeconds(res: Response): number | null {
  const header = res.headers.get("retry-after")?.trim();
  if (!header) return null;
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3_600) : null;
}

/** The wait before retry number `attempt` (1 = first retry): Retry-After if given, else 2^(n-1) x base +-25%. */
export function retryDelayMs(attempt: number, options: RetryOptions, retryAfter: number | null = null): number {
  if (retryAfter !== null) return retryAfter * 1_000;
  const exp = options.baseDelayMs * 2 ** (attempt - 1);
  const jitter = 0.75 + 0.5 * (options.random ?? Math.random)();
  return Math.round(exp * jitter);
}

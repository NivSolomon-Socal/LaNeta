/**
 * When UserContext retries a failed GET /api/user/me by itself, before showing the
 * "No pudimos cargar tu cuenta" screen. Protected pages wait for /me, so one passing
 * failure (a 429, a deploy's 502, a dropped connection) must not lock the player out.
 */

/** Retries after the first attempt. */
export const MAX_ME_RETRIES = 3
/** A longer wait (e.g. a Retry-After of a minute) shows the retry screen instead of a blank page. */
export const MAX_ME_RETRY_DELAY_MS = 10_000

/** Statuses worth retrying: rate limited, timeouts and server/gateway errors. */
const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504])

/** `status` undefined means the request itself failed (network error, unreadable body). */
export function isTransientFailure(status: number | undefined): boolean {
  return status === undefined || TRANSIENT_STATUSES.has(status)
}

/**
 * Milliseconds to wait before retry number `attempt` (0 = the first retry), or null
 * to stop retrying. Honours the API's Retry-After (seconds); otherwise backs off
 * 1 s, 2 s, 4 s. `jitter` (0–1) spreads players who failed at the same moment.
 */
export function meRetryDelayMs(
  attempt: number,
  status: number | undefined,
  retryAfter: string | null | undefined,
  jitter = Math.random(),
): number | null {
  if (attempt >= MAX_ME_RETRIES || !isTransientFailure(status)) return null
  const seconds = Number(retryAfter)
  const base = retryAfter && Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000 * 2 ** attempt
  if (base > MAX_ME_RETRY_DELAY_MS) return null
  return Math.round(base + jitter * 500)
}

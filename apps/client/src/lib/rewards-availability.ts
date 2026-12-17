/**
 * Whether the rewards API can be used. The client shows every rewards feature, but while
 * the API isn't there (apps/api has no /api/rewards/* routes until the rewards PRs are
 * merged) its buttons and links are disabled instead of failing.
 * - checking: no answer yet (or signed out / token not ready)
 * - available: the API answered
 * - unavailable: the API isn't there; features show a new user's default state
 * - error: a temporary failure (rate limit, server or network error), probed again every
 *   `REWARDS_RETRY_MS`; features show an error, not placeholder 0-point rewards
 */
export type RewardsStatus = 'checking' | 'available' | 'unavailable' | 'error'

/** Tooltip and aria text on every disabled rewards control. */
export const REWARDS_UNAVAILABLE_TEXT = 'Recompensas no disponibles por ahora'

/** How long to wait before probing again after a temporary failure. */
export const REWARDS_RETRY_MS = 30_000

/**
 * The status from the probe's HTTP answer: 2xx → available; a temporary failure (429, 5xx,
 * a network error passed as `undefined`) → error, probed again; 401/403 (signed out or token
 * not ready) → null, no decision yet; any other 4xx (404 for a missing route, 400, 405, 410 …)
 * → unavailable: probing again would get the same answer.
 */
export function rewardsStatusFromResponse(status: number | undefined): RewardsStatus | null {
  if (status !== undefined && status >= 200 && status < 300) return 'available'
  if (isTemporaryFailure(status)) return 'error'
  if (status === 401 || status === 403) return null
  return 'unavailable'
}

/** True when the probe failed in a way that is worth retrying (rate limit, server or network error). */
export function isTemporaryFailure(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500
}

/**
 * Whether the rewards API can be used. The client shows every rewards feature, but while
 * the API isn't there (apps/api has no /api/rewards/* routes until the rewards PRs are
 * merged) its buttons and links are disabled instead of failing.
 */
export type RewardsStatus = 'checking' | 'available' | 'unavailable'

/** Tooltip and aria text on every disabled rewards control. */
export const REWARDS_UNAVAILABLE_TEXT = 'Recompensas no disponibles por ahora'

/** How long to wait before probing again after a temporary failure. */
export const REWARDS_RETRY_MS = 30_000

/**
 * The status from the probe's HTTP answer: 2xx → available; 404 (the route is missing) →
 * unavailable; anything else → null, no decision yet. That covers 401/403 (signed out or
 * token not ready) and temporary failures (429, 5xx, a network error passed as `undefined`):
 * the status stays "checking" so no placeholder 0-point rewards are shown, and
 * `isTemporaryFailure` tells the caller to probe again. Other 4xx answers (400, 405 …) are
 * not retried: probing again would get the same answer.
 */
export function rewardsStatusFromResponse(status: number | undefined): RewardsStatus | null {
  if (status !== undefined && status >= 200 && status < 300) return 'available'
  if (status === 404) return 'unavailable'
  return null
}

/** True when the probe failed in a way that is worth retrying (rate limit, server or network error). */
export function isTemporaryFailure(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500
}

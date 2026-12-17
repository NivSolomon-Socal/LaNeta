/**
 * Whether the rewards API can be used. The client shows every rewards feature, but while
 * the API isn't there (apps/api has no /api/rewards/* routes until the rewards PRs are
 * merged) its buttons and links are disabled instead of failing.
 */
export type RewardsStatus = 'checking' | 'available' | 'unavailable'

/** Tooltip and aria text on every disabled rewards control. */
export const REWARDS_UNAVAILABLE_TEXT = 'Recompensas no disponibles por ahora'

/**
 * The status from the probe's HTTP answer: 2xx → available; 401/403 → no decision yet
 * (signed out or token not ready, so null: keep checking); any other status (404 from a
 * missing route, 5xx from the client's own proxy) → unavailable. A network error is
 * passed as `undefined` and counts as unavailable.
 */
export function rewardsStatusFromResponse(status: number | undefined): RewardsStatus | null {
  if (status === undefined) return 'unavailable'
  if (status >= 200 && status < 300) return 'available'
  if (status === 401 || status === 403) return null
  return 'unavailable'
}

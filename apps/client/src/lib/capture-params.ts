/** Query param that carries a referral code, and the localStorage key the rewards context reads it from. */
export const REF_PARAM = 'ref'
export const REF_STORAGE_KEY = 'ref'
/** A saved referral code is ignored (and removed) after this long. */
export const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** What is stored under `ref`: the code and when it was captured. */
export function serializeRef(code: string, now: number): string {
  return JSON.stringify({ code, savedAt: now })
}

/** A saved referral code: the code and when it was captured (ms since epoch). */
export interface StoredRef {
  code: string
  savedAt: number
}

/**
 * The referral code in a stored value, or null when there is none, it is older than 30 days, or
 * it is unreadable. A value with no timestamp counts as unreadable: nothing ever stored one (the
 * old client never saved `ref`), and without one it can't be shown to predate the sign-up.
 */
export function parseStoredRef(raw: string | null, now: number): StoredRef | null {
  if (!raw) return null
  try {
    const { code, savedAt } = JSON.parse(raw) as { code?: unknown; savedAt?: unknown }
    if (typeof code !== 'string' || !code || typeof savedAt !== 'number') return null
    if (now - savedAt > REF_TTL_MS) return null
    return { code, savedAt }
  } catch {
    return null
  }
}

/** Reads the saved referral code; an expired or unreadable value is removed. */
export function readStoredRef(
  storage: { getItem(key: string): string | null; removeItem(key: string): void },
  now: number = Date.now(),
): StoredRef | null {
  const raw = storage.getItem(REF_STORAGE_KEY)
  const ref = parseStoredRef(raw, now)
  if (raw && !ref) storage.removeItem(REF_STORAGE_KEY)
  return ref
}

/** Slack for a browser clock that runs ahead of the server's. */
export const REF_SIGNUP_GRACE_MS = 10 * 60 * 1000

/**
 * Whether a referral code may be applied to this account: only when it was captured before the
 * account was created (within `REF_SIGNUP_GRACE_MS` for clock skew), i.e. the invite link brought
 * a new user. The legacy API (`processReferralSignup`) doesn't check that the user is new, so an
 * existing user opening someone's link would otherwise earn that person referral points.
 * Null when the account's creation time is unknown: decide nothing, keep the code.
 */
export function refAppliesToAccount(
  savedAt: number,
  accountCreatedAt: string | number | null | undefined,
  graceMs: number = REF_SIGNUP_GRACE_MS,
): boolean | null {
  if (accountCreatedAt == null || accountCreatedAt === '') return null
  const created = typeof accountCreatedAt === 'number' ? accountCreatedAt : Date.parse(accountCreatedAt)
  if (!Number.isFinite(created)) return null
  return savedAt <= created + graceMs
}

/**
 * Whether the API's answer to apply-referral means the code will never work for this user, so it
 * is dropped instead of being sent on every app load: a 4xx other than 401/403 (signed out, token
 * not ready) and 429 (rate limit). 400 is an unknown or own code in the legacy API.
 */
export function isRefRejected(status: number): boolean {
  return status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 429
}

/**
 * Saves the `area` and `ref` query params of the current URL; returns the keys it saved. `ref`
 * is stored with a timestamp (see `serializeRef`); a newer link replaces an older code.
 */
export function captureParams(
  params: { get(key: string): string | null },
  storage: { setItem(key: string, value: string): void },
  now: number = Date.now(),
): string[] {
  const saved: string[] = []
  const area = params.get('area')
  if (area) {
    storage.setItem('area', area)
    saved.push('area')
  }
  const ref = params.get(REF_PARAM)?.trim()
  if (ref) {
    storage.setItem(REF_STORAGE_KEY, serializeRef(ref, now))
    saved.push(REF_PARAM)
  }
  return saved
}

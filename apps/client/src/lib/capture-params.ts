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

/** Answers to apply-referral that mean the code itself was refused (400 is an unknown or own code in the legacy API). */
const REF_REJECTED_STATUSES = new Set([400, 409, 422])

/**
 * Whether the API's answer to apply-referral means the code will never work for this user, so it
 * is dropped instead of being sent on every app load: only 400, 409 and 422. Anything else keeps
 * it, including 404, which means the route isn't ported yet (the rewards proxy passes it through).
 */
export function isRefRejected(status: number): boolean {
  return REF_REJECTED_STATUSES.has(status)
}

/** Plain query params saved as is: the ad/affiliate tracking values and the market area. */
export const TRACKED_PARAMS = ['var1', 'var2', 'area'] as const

/**
 * The query params of a landing URL, including those of the page a visitor was going to: a
 * signed-out visit to a page that needs sign-in lands on `/sign-in?redirect_url=<that URL>`
 * (Clerk), so `/dashboard?ref=ABC` arrives as `/sign-in?redirect_url=…%3Fref%3DABC`. A param on
 * the URL itself wins over the same one in `redirect_url`. Its host isn't checked: behind a proxy
 * Clerk may build it with an internal host, and anyone can put `?ref=` on a link directly anyway.
 * `origin` only resolves a relative `redirect_url`.
 */
export function landingParams(search: string, origin: string): URLSearchParams {
  const params = new URLSearchParams(search)
  const redirectUrl = params.get('redirect_url')
  if (!redirectUrl) return params
  let target: URL
  try {
    target = new URL(redirectUrl, origin)
  } catch {
    return params
  }
  const merged = new URLSearchParams(target.search)
  merged.delete('redirect_url')
  for (const [key, value] of params) merged.set(key, value)
  return merged
}

/**
 * A path with the given query params appended, for a server redirect that must keep them
 * (`/?ref=ABC` → `/sign-in?ref=ABC`). Takes Next's `searchParams` (repeated keys as arrays).
 */
export function pathWithParams(
  path: string,
  searchParams: Record<string, string | string[] | undefined>,
): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, v)
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

/**
 * Saves the `var1`, `var2`, `area` and `ref` query params (pass `landingParams` to include those
 * in `redirect_url`); returns the keys it saved. `ref`
 * is stored with a timestamp (see `serializeRef`); a different code replaces the stored one.
 * Opening the same code again keeps its first capture time, so a new user who taps the invite
 * link again after signing up still counts as brought in by it.
 */
export function captureParams(
  params: { get(key: string): string | null },
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void },
  now: number = Date.now(),
): string[] {
  const saved: string[] = []
  for (const key of TRACKED_PARAMS) {
    const value = params.get(key)
    if (value) {
      storage.setItem(key, value)
      saved.push(key)
    }
  }
  const ref = params.get(REF_PARAM)?.trim()
  if (ref) {
    const stored = parseStoredRef(storage.getItem(REF_STORAGE_KEY), now)
    if (stored?.code !== ref) storage.setItem(REF_STORAGE_KEY, serializeRef(ref, now))
    saved.push(REF_PARAM)
  }
  return saved
}

/**
 * Link attribution: who brought a visitor. One place for every rule.
 *
 * Saved by src/proxy.ts on the first request that carries the values, before any page,
 * redirect or script can lose them, as first-party cookies:
 * - `var1` (network), `var2` (click id), `area` (affiliate area): `laneta_var1/var2/area`,
 *   1 year. First click wins, and var1 + var2 are one set (resolveTracking). Kept after
 *   sign-up: outbound bookmaker links carry them, signed in or out (useTrackingParams).
 * - `ref` (a player's invite code, for rewards): `laneta_ref` = `{code, savedAt}`, 30 days.
 *   A different code replaces it; the same code keeps its first `savedAt`. Cleared once
 *   the API accepts or refuses it (src/app/api/rewards/apply-referral/route.ts).
 *
 * The values are also read from Clerk's `redirect_url` (landingParams): a signed-out visit
 * to a protected page is redirected to sign-in before the proxy can set a cookie on it.
 *
 * The browser captures nothing. It only reads the cookies (outbound links, and whether a
 * referral is waiting) and moves values older builds left in localStorage into them once
 * (migrateLegacyStorage).
 */

// ---------- Params ----------

/** Affiliate params, saved as is. */
export const TRACKED_PARAMS = ['var1', 'var2', 'area'] as const
export type TrackedParam = (typeof TRACKED_PARAMS)[number]
export type TrackingSet = Partial<Record<TrackedParam, string>>

/** Query param that carries a player's invite code. */
export const REF_PARAM = 'ref'

/** Every param attribution keeps. */
export const ATTRIBUTION_PARAMS = [...TRACKED_PARAMS, REF_PARAM] as const

type ParamsLike = { get(name: string): string | null }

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
 * With `keys`, only those params are kept.
 */
export function pathWithParams(
  path: string,
  searchParams: Record<string, string | string[] | undefined>,
  keys?: readonly string[],
): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(searchParams)) {
    if (keys && !keys.includes(key)) continue
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, v)
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

/** The tracked params present (non-empty) in a query. */
export function pickTrackingParams(params: ParamsLike): TrackingSet {
  const out: TrackingSet = {}
  for (const key of TRACKED_PARAMS) {
    const value = params.get(key)
    if (value) out[key] = value
  }
  return out
}

// ---------- Rules ----------

const hasPartner = (set: TrackingSet) => Boolean(set.var1 || set.var2)
const clean = (set: TrackingSet): TrackingSet =>
  Object.fromEntries(Object.entries(set).filter(([, v]) => v)) as TrackingSet

/**
 * What to keep when a link arrives (first click wins):
 * - a partner (var1/var2) is already stored: the stored partner stays; the link's
 *   var1/var2/area are ignored, so two partners are never mixed;
 * - no partner stored and the link has one: its var1 and var2 are taken together
 *   (one missing from the link stays empty); area fills only while empty;
 * - a link with only area: area fills only while empty.
 * The API keeps the same rule (saveTracking).
 */
export function resolveTracking(stored: TrackingSet, incoming: TrackingSet): TrackingSet {
  if (hasPartner(incoming) && !hasPartner(stored)) {
    return clean({ var1: incoming.var1, var2: incoming.var2, area: stored.area || incoming.area })
  }
  if (hasPartner(incoming)) return clean(stored)
  return clean({ ...stored, area: stored.area || incoming.area })
}

/** A saved invite code older than this is ignored. */
export const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** A saved invite code: the code and when it was first seen (ms since epoch). */
export interface StoredRef {
  code: string
  savedAt: number
}

export function serializeRef(code: string, now: number): string {
  return JSON.stringify({ code, savedAt: now })
}

/**
 * The invite code in a stored value, or null when there is none, it is older than 30 days, or
 * it is unreadable. A value with no timestamp counts as unreadable: without one it can't be
 * shown to predate the sign-up.
 */
export function parseStoredRef(raw: string | null | undefined, now: number): StoredRef | null {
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

/**
 * The invite code to keep when a link with `?ref=` arrives: a different code replaces the stored
 * one; the same code keeps its first time, so a new user who taps the invite link again after
 * signing up still counts as brought in by it. Null when nothing changes.
 */
export function resolveRef(stored: StoredRef | null, incoming: string | null | undefined, now: number): StoredRef | null {
  const code = incoming?.trim()
  if (!code || stored?.code === code) return null
  return { code, savedAt: now }
}

/** Slack for the clocks of the proxy and Clerk. */
export const REF_SIGNUP_GRACE_MS = 10 * 60 * 1000

/**
 * Whether an invite code may be applied to this account: only when it was saved before the
 * account was created (within `REF_SIGNUP_GRACE_MS`), i.e. the invite link brought a new user.
 * The legacy API (`processReferralSignup`) doesn't check that the user is new, so an existing user
 * opening someone's link would otherwise earn that person referral points.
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

export type RefDecision = { action: 'none' } | { action: 'drop' } | { action: 'wait' } | { action: 'send'; code: string }

/**
 * What to do with a saved invite code for a signed-in account:
 * - `none`: nothing saved (or expired / unreadable: `drop` clears such a cookie);
 * - `drop`: the account existed before the code was saved, so it can't have been brought by it;
 * - `wait`: the account's creation time is unknown, keep the code and try later;
 * - `send`: send it to the API.
 */
export function refDecision(
  rawCookie: string | null | undefined,
  accountCreatedAt: string | number | null | undefined,
  now: number = Date.now(),
): RefDecision {
  if (!rawCookie) return { action: 'none' }
  const ref = parseStoredRef(rawCookie, now)
  if (!ref) return { action: 'drop' }
  const applies = refAppliesToAccount(ref.savedAt, accountCreatedAt)
  if (applies === null) return { action: 'wait' }
  return applies ? { action: 'send', code: ref.code } : { action: 'drop' }
}

/** Answers to apply-referral that mean the code itself was refused (400 is an unknown or own code in the legacy API). */
const REF_REJECTED_STATUSES = new Set([400, 409, 422])

/**
 * Whether the API's answer to apply-referral means the code will never work for this user, so it
 * is dropped instead of being sent again: only 400, 409 and 422. Anything else keeps it,
 * including 404, which means the route isn't ported yet.
 */
export function isRefRejected(status: number): boolean {
  return REF_REJECTED_STATUSES.has(status)
}

// ---------- Cookies ----------

/** Affiliate cookies keep attribution for a year. */
export const TRACKING_COOKIE_MAX_AGE = 60 * 60 * 24 * 365
export const trackingCookieName = (key: TrackedParam) => `laneta_${key}`
export const REF_COOKIE = 'laneta_ref'

/** Cookie options shared by every attribution cookie (readable by the page: outbound links use them). */
export function attributionCookieOptions(maxAge: number, secure: boolean) {
  return { path: '/', maxAge, sameSite: 'lax' as const, secure }
}

/** Seconds a saved code has left, at least 1. */
export function refCookieMaxAge(savedAt: number, now: number): number {
  return Math.max(1, Math.floor((savedAt + REF_TTL_MS - now) / 1000))
}

type RequestCookies = { get(name: string): { value: string } | undefined }
type CookieJar = {
  set(name: string, value: string, options: ReturnType<typeof attributionCookieOptions>): unknown
}

/** The affiliate set held in a request's cookies. */
export function trackingFromCookies(cookies: RequestCookies): TrackingSet {
  const set: TrackingSet = {}
  for (const key of TRACKED_PARAMS) {
    const value = cookies.get(trackingCookieName(key))?.value
    if (value) set[key] = value
  }
  return set
}

/** The invite code held in a request's cookies (null when expired or unreadable). */
export function refFromCookies(cookies: RequestCookies, now: number = Date.now()): StoredRef | null {
  return parseStoredRef(cookies.get(REF_COOKIE)?.value, now)
}

/**
 * Proxy: writes a cookie on the response for each value a landing URL adds to what the request's
 * cookies already hold (resolveTracking, resolveRef). Reads `redirect_url` too (landingParams).
 */
export function saveAttribution(url: URL, cookies: CookieJar, requestCookies: RequestCookies, now: number = Date.now()): void {
  const params = landingParams(url.search, url.origin)
  const secure = url.protocol === 'https:'

  const incoming = pickTrackingParams(params)
  if (Object.keys(incoming).length) {
    const stored = trackingFromCookies(requestCookies)
    const next = resolveTracking(stored, incoming)
    for (const [key, value] of Object.entries(next) as [TrackedParam, string][]) {
      if (stored[key] === value) continue
      cookies.set(trackingCookieName(key), value, attributionCookieOptions(TRACKING_COOKIE_MAX_AGE, secure))
    }
  }

  const ref = resolveRef(refFromCookies(requestCookies, now), params.get(REF_PARAM), now)
  if (ref) cookies.set(REF_COOKIE, serializeRef(ref.code, ref.savedAt), attributionCookieOptions(refCookieMaxAge(ref.savedAt, now), secure))
}

// ---------- Browser ----------

/** A cookie's value from a document.cookie string, or null. */
export function readCookie(cookieHeader: string, name: string): string | null {
  const prefix = `${name}=`
  for (const part of cookieHeader.split(';')) {
    const p = part.trim()
    if (p.startsWith(prefix)) {
      try {
        return decodeURIComponent(p.slice(prefix.length)) || null
      } catch {
        return null
      }
    }
  }
  return null
}

/** A Set-Cookie-style string for document.cookie (`maxAge` 0 deletes). */
export function cookieString(name: string, value: string, maxAge: number, secure: boolean): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? '; Secure' : ''}`
}

const browserCookies = (): RequestCookies => ({
  get: (name) => {
    const value = readCookie(document.cookie, name)
    return value === null ? undefined : { value }
  },
})

/** localStorage keys older builds saved attribution under. */
const LEGACY_KEYS = [...TRACKED_PARAMS, REF_PARAM] as const

/**
 * Browser, once per visitor: moves values older builds saved in localStorage into the cookies
 * (the same rules apply: a partner already in the cookies wins, a different valid code replaces
 * the cookie's only when the cookie has none) and deletes them from localStorage.
 */
export function migrateLegacyStorage(now: number = Date.now()): void {
  if (typeof window === 'undefined') return
  let storage: Storage
  const legacy: Record<string, string> = {}
  try {
    storage = window.localStorage
    for (const key of LEGACY_KEYS) {
      const value = storage.getItem(key)
      if (value) legacy[key] = value
    }
  } catch {
    return // localStorage blocked: nothing was saved there either
  }
  if (!Object.keys(legacy).length) return

  const secure = window.location.protocol === 'https:'
  const jar = browserCookies()
  const stored = trackingFromCookies(jar)
  const next = resolveTracking(stored, pickTrackingParams({ get: (k) => legacy[k] ?? null }))
  for (const [key, value] of Object.entries(next) as [TrackedParam, string][]) {
    if (stored[key] !== value) document.cookie = cookieString(trackingCookieName(key), value, TRACKING_COOKIE_MAX_AGE, secure)
  }
  const legacyRef = parseStoredRef(legacy[REF_PARAM], now)
  if (legacyRef && !refFromCookies(jar, now)) {
    document.cookie = cookieString(REF_COOKIE, serializeRef(legacyRef.code, legacyRef.savedAt), refCookieMaxAge(legacyRef.savedAt, now), secure)
  }
  for (const key of Object.keys(legacy)) storage.removeItem(key)
}

/** Browser: the stored affiliate set. */
export function readStoredTracking(): TrackingSet {
  if (typeof window === 'undefined') return {}
  migrateLegacyStorage()
  return trackingFromCookies(browserCookies())
}

/** Browser: one affiliate param of the stored set, or null. */
export function getStoredTrackingParam(key: TrackedParam): string | null {
  return readStoredTracking()[key] ?? null
}

/** Browser: whether an unexpired invite code is waiting to be applied. */
export function hasPendingRef(now: number = Date.now()): boolean {
  if (typeof window === 'undefined') return false
  migrateLegacyStorage(now)
  return refFromCookies(browserCookies(), now) !== null
}

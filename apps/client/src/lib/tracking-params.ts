/**
 * Affiliate attribution params: var1 (network), var2 (click id), area (referral code).
 *
 * They arrive on inbound links and are stored two ways:
 * - first-party cookies, set by src/proxy.ts on the request that carries them (before any
 *   redirect can drop the query string) and again by useQueryParams in the browser;
 * - localStorage, set by useQueryParams.
 * Reads prefer localStorage and fall back to the cookie.
 *
 * First click wins, and var1 + var2 are one set (resolveTracking): once a partner is
 * stored, a later link from another partner changes nothing, and values from two
 * partners are never mixed. The server keeps the same rule (saveTracking).
 */
export const TRACKED_PARAMS = ['var1', 'var2', 'area'] as const
export type TrackedParam = (typeof TRACKED_PARAMS)[number]

/** Cookies keep attribution for a year. */
export const TRACKING_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export const trackingCookieName = (key: TrackedParam) => `laneta_${key}`

type ParamsLike = { get(name: string): string | null }
export type TrackingSet = Partial<Record<TrackedParam, string>>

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
 */
export function resolveTracking(stored: TrackingSet, incoming: TrackingSet): TrackingSet {
  if (hasPartner(incoming) && !hasPartner(stored)) {
    return clean({ var1: incoming.var1, var2: incoming.var2, area: stored.area || incoming.area })
  }
  if (hasPartner(incoming)) return clean(stored)
  return clean({ ...stored, area: stored.area || incoming.area })
}

/** The tracked params present (non-empty) in a query. */
export function pickTrackingParams(params: ParamsLike): Partial<Record<TrackedParam, string>> {
  const out: Partial<Record<TrackedParam, string>> = {}
  for (const key of TRACKED_PARAMS) {
    const value = params.get(key)
    if (value) out[key] = value
  }
  return out
}

/**
 * The path with the tracked params of a page's searchParams appended, so a redirect
 * (e.g. the app root → /sign-in) keeps the attribution. Other params are dropped.
 */
export function withTrackingParams(
  path: string,
  searchParams: Record<string, string | string[] | undefined>,
): string {
  const qs = new URLSearchParams()
  for (const key of TRACKED_PARAMS) {
    const raw = searchParams[key]
    const value = Array.isArray(raw) ? raw[0] : raw
    if (value) qs.set(key, value)
  }
  const s = qs.toString()
  return s ? `${path}${path.includes('?') ? '&' : '?'}${s}` : path
}

type CookieJar = {
  set(name: string, value: string, options: { path: string; maxAge: number; sameSite: 'lax'; secure: boolean }): unknown
}
type RequestCookies = { get(name: string): { value: string } | undefined }

/** The tracking set held in the request's cookies. */
export function trackingFromCookies(cookies: RequestCookies): TrackingSet {
  const set: TrackingSet = {}
  for (const key of TRACKED_PARAMS) {
    const value = cookies.get(trackingCookieName(key))?.value
    if (value) set[key] = value
  }
  return set
}

/**
 * Writes a 1-year cookie on the response for each value resolveTracking adds from the
 * request URL to what the request's cookies already hold. A stored partner is never replaced.
 */
export function setTrackingCookies(url: URL, cookies: CookieJar, requestCookies?: RequestCookies): void {
  const incoming = pickTrackingParams(url.searchParams)
  if (!Object.keys(incoming).length) return
  const stored = requestCookies ? trackingFromCookies(requestCookies) : {}
  const next = resolveTracking(stored, incoming)
  for (const [key, value] of Object.entries(next) as [TrackedParam, string][]) {
    if (stored[key] === value) continue
    cookies.set(trackingCookieName(key), value, {
      path: '/',
      maxAge: TRACKING_COOKIE_MAX_AGE,
      sameSite: 'lax',
      secure: url.protocol === 'https:',
    })
  }
}

/** A Set-Cookie-style string for document.cookie. */
export function trackingCookieString(key: TrackedParam, value: string, secure: boolean): string {
  return `${trackingCookieName(key)}=${encodeURIComponent(value)}; Path=/; Max-Age=${TRACKING_COOKIE_MAX_AGE}; SameSite=Lax${secure ? '; Secure' : ''}`
}

/** A tracked param's value from a document.cookie string, or null. */
export function readTrackingCookie(cookieHeader: string, key: TrackedParam): string | null {
  const name = `${trackingCookieName(key)}=`
  for (const part of cookieHeader.split(';')) {
    const p = part.trim()
    if (p.startsWith(name)) {
      try {
        return decodeURIComponent(p.slice(name.length)) || null
      } catch {
        return null
      }
    }
  }
  return null
}

function readLocalStorage(): TrackingSet {
  const set: TrackingSet = {}
  try {
    for (const key of TRACKED_PARAMS) {
      const value = window.localStorage.getItem(key)
      if (value) set[key] = value
    }
  } catch {
    // localStorage blocked: the cookies still hold the set
  }
  return set
}

function readCookies(): TrackingSet {
  const set: TrackingSet = {}
  for (const key of TRACKED_PARAMS) {
    const value = readTrackingCookie(document.cookie, key)
    if (value) set[key] = value
  }
  return set
}

/**
 * Browser: the stored tracking set. The partner (var1 + var2) comes from one place only,
 * localStorage when it holds one, else the cookies, so the two are never mixed.
 */
export function readStoredTracking(): TrackingSet {
  if (typeof window === 'undefined') return {}
  const local = readLocalStorage()
  const cookie = readCookies()
  const partner = hasPartner(local) ? local : hasPartner(cookie) ? cookie : {}
  return clean({ var1: partner.var1, var2: partner.var2, area: local.area || cookie.area })
}

/** Browser: one tracked param of the stored set, or null. */
export function getStoredTrackingParam(key: TrackedParam): string | null {
  return readStoredTracking()[key] ?? null
}

/**
 * Browser: makes localStorage and the 1-year cookies hold exactly this set
 * (values not in it are removed from both).
 */
export function writeStoredTracking(set: TrackingSet): void {
  if (typeof window === 'undefined') return
  const secure = window.location.protocol === 'https:'
  for (const key of TRACKED_PARAMS) {
    const value = set[key]
    try {
      if (value) window.localStorage.setItem(key, value)
      else window.localStorage.removeItem(key)
    } catch {
      // localStorage blocked: the cookie still keeps it
    }
    document.cookie = value
      ? trackingCookieString(key, value, secure)
      : `${trackingCookieName(key)}=; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`
  }
}

/**
 * Browser: applies a link's tracking params to what is stored (resolveTracking),
 * writes the result to both stores and returns it.
 */
export function captureTracking(incoming: TrackingSet): TrackingSet {
  const next = resolveTracking(readStoredTracking(), incoming)
  writeStoredTracking(next)
  return next
}

/**
 * Affiliate attribution params: var1 (network), var2 (click id), area (referral code).
 *
 * They arrive on inbound links and are stored two ways:
 * - first-party cookies, set by src/proxy.ts on the request that carries them (before any
 *   redirect can drop the query string) and again by useQueryParams in the browser;
 * - localStorage, set by useQueryParams.
 * Reads prefer localStorage and fall back to the cookie.
 */
export const TRACKED_PARAMS = ['var1', 'var2', 'area'] as const
export type TrackedParam = (typeof TRACKED_PARAMS)[number]

/** Cookies keep attribution for a year. */
export const TRACKING_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export const trackingCookieName = (key: TrackedParam) => `laneta_${key}`

type ParamsLike = { get(name: string): string | null }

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

/** Writes a 1-year cookie on the response for each tracked param in the request URL. */
export function setTrackingCookies(url: URL, cookies: CookieJar): void {
  const found = pickTrackingParams(url.searchParams)
  for (const [key, value] of Object.entries(found) as [TrackedParam, string][]) {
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

/** Browser: localStorage first, then the cookie. Null on the server or when absent. */
export function getStoredTrackingParam(key: TrackedParam): string | null {
  if (typeof window === 'undefined') return null
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(key)
  } catch {
    // localStorage blocked: fall back to the cookie
  }
  return stored || readTrackingCookie(document.cookie, key)
}

/** Browser: saves a tracked param in localStorage and a 1-year cookie. */
export function storeTrackingParam(key: TrackedParam, value: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // localStorage blocked: the cookie still keeps it
  }
  document.cookie = trackingCookieString(key, value, window.location.protocol === 'https:')
}

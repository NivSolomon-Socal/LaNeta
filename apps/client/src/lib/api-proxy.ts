/**
 * Headers for the client's server routes (src/app/api/**) when they call apps/api.
 *
 * Those calls leave from this app's server, so the API would see the same address for
 * every player and count them all against one rate limit. These headers pass on the
 * player's own IP; the API trusts it only with the shared CLIENT_PROXY_SECRET
 * (apps/api/lib/rate-limit.ts, clientIp). Server-side only: the secret must never
 * reach the browser.
 */
export const CLIENT_IP_HEADER = 'X-Client-IP'
export const CLIENT_PROXY_KEY_HEADER = 'X-Client-Proxy-Key'

/**
 * The player's IP as this app's server received it. In production only X-Real-IP
 * (set by Railway's edge); X-Forwarded-For can hold entries the browser wrote itself.
 * Outside production the last X-Forwarded-For entry is the fallback.
 */
export function playerIp(request: Pick<Request, 'headers'>): string | null {
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  if (process.env.NODE_ENV === 'production') return null
  const forwarded = request.headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  return forwarded?.at(-1) ?? null
}

/**
 * The player's IP and the proxy key, to spread into the headers of a call to apps/api.
 * Empty when CLIENT_PROXY_SECRET isn't set or the IP is unknown: the API then counts
 * the call as before.
 */
export function apiProxyHeaders(request: Pick<Request, 'headers'>): Record<string, string> {
  const secret = process.env.CLIENT_PROXY_SECRET
  const ip = playerIp(request)
  if (!secret || !ip) return {}
  return { [CLIENT_IP_HEADER]: ip, [CLIENT_PROXY_KEY_HEADER]: secret }
}

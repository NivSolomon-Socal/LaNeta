/**
 * The JSON body the client's API proxy sends back for an upstream answer. A JSON body is passed
 * through as is. A non-JSON body (e.g. Next.js's HTML 404 page for a route the API doesn't have
 * yet, or a load balancer's 502 page) becomes `{ success: false, error }`, and the caller keeps
 * the upstream status, so a missing route stays a 404 instead of turning into the proxy's 500.
 */
export function proxyBody(status: number, text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return { success: false, error: status === 404 ? 'Not found' : 'Upstream error' }
  }
}

/** A 2xx with a body that isn't JSON is not a success the app can use: answer 502. */
export function proxyStatus(status: number, text: string): number {
  if (status < 200 || status >= 300) return status
  try {
    JSON.parse(text)
    return status
  } catch {
    return 502
  }
}

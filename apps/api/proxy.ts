import { NextResponse, type NextRequest } from "next/server";
import { hasValidApiKey } from "@/lib/api-key";
import { corsHeaders, isPreflight, preflightResponse } from "@/lib/cors";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

// Not rate limited (as in laneta-server): webhooks are signed and come from
// providers in bursts; health checks come from the platform.
const EXEMPT = [/^\/api\/webhooks(\/|$)/, /^\/api\/health\/?$/];

export function isRateLimitExempt(pathname: string): boolean {
  return EXEMPT.some((pattern) => pattern.test(pathname));
}

/**
 * CORS first, then the general rate limit (100 requests per minute per IP) for every
 * /api route. A browser's preflight is answered here and never counted, as in
 * laneta-server (CORS ran before the limiter). Responses to allowed origins carry the
 * CORS headers, a 429 included, so the app can read the error instead of seeing a
 * CORS failure.
 * Internal calls with a valid X-API-Key (e.g. the worker over Railway's private
 * network) skip the limit: they carry no X-Real-IP, so they would all share one
 * "unknown" bucket and block each other.
 */
export async function proxy(request: NextRequest) {
  if (isPreflight(request)) return preflightResponse(request);

  const cors = corsHeaders(request.headers.get("origin"));
  if (isRateLimitExempt(request.nextUrl.pathname) || hasValidApiKey(request)) {
    return withHeaders(NextResponse.next(), cors);
  }

  const { blocked, headers } = await checkRateLimit(request, RATE_LIMITS.general);
  if (blocked) return withHeaders(blocked, cors);
  return withHeaders(NextResponse.next(), { ...headers, ...cors });
}

export const config = {
  matcher: "/api/:path*",
};

import { NextResponse, type NextRequest } from "next/server";
import { hasValidApiKey } from "@/lib/api-key";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

// Not rate limited (as in laneta-server): webhooks are signed and come from
// providers in bursts; health checks come from the platform. Only the real
// webhook paths: any other /api/webhooks/* path is limited like the rest.
const EXEMPT = [/^\/api\/webhooks\/(clerk|resend)\/?$/, /^\/api\/health\/?$/];

export function isRateLimitExempt(pathname: string): boolean {
  return EXEMPT.some((pattern) => pattern.test(pathname));
}

/**
 * General rate limit (100 requests per minute per IP) for every /api route.
 * Internal calls with a valid X-API-Key (e.g. the worker over Railway's private
 * network) are skipped: they carry no X-Real-IP, so they would all share one
 * "unknown" bucket and block each other.
 */
export async function proxy(request: NextRequest) {
  if (isRateLimitExempt(request.nextUrl.pathname) || hasValidApiKey(request)) return NextResponse.next();

  const { blocked, headers } = await checkRateLimit(request, RATE_LIMITS.general);
  if (blocked) return blocked;
  return withHeaders(NextResponse.next(), headers);
}

export const config = {
  matcher: "/api/:path*",
};

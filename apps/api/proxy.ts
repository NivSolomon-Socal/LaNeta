import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

// Not rate limited (as in laneta-server): webhooks are signed and come from
// providers in bursts; health checks come from the platform.
const EXEMPT = [/^\/api\/webhooks(\/|$)/, /^\/api\/health\/?$/];

export function isRateLimitExempt(pathname: string): boolean {
  return EXEMPT.some((pattern) => pattern.test(pathname));
}

/** General rate limit (100 requests per minute per IP) for every /api route. */
export async function proxy(request: NextRequest) {
  if (isRateLimitExempt(request.nextUrl.pathname)) return NextResponse.next();

  const { blocked, headers } = await checkRateLimit(request, RATE_LIMITS.general);
  if (blocked) return blocked;
  return withHeaders(NextResponse.next(), headers);
}

export const config = {
  matcher: "/api/:path*",
};

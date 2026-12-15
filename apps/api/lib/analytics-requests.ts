import { getAnalytics, type AnalyticsUser } from "@laneta/analytics";
import { RATE_LIMITS } from "./rate-limit";

/** A signed-in request slower than this sends "slow_request". */
export const SLOW_REQUEST_MS = 3_000;

/** The route's path (no query string, so no tokens or search text end up in events). */
const routeOf = (req: Request) => new URL(req.url).pathname;

/**
 * PostHog friction events for a signed-in user's request (catalog section 17):
 * "rate_limited" for a 429, "validation_failed" for a 400, "api_error" for any other
 * 4xx/5xx, and "slow_request" above SLOW_REQUEST_MS. Reads the error message from a copy
 * of the response, in the background: the response itself is untouched.
 */
export function trackRequestOutcome(req: Request, user: AnalyticsUser, response: Response, durationMs: number): void {
  const analytics = getAnalytics();
  if (!analytics.enabled) return;
  const route = routeOf(req);
  if (durationMs > SLOW_REQUEST_MS) analytics.trackUser(user, "slow_request", { route, method: req.method, duration_ms: durationMs });
  if (response.status < 400) return;

  const copy = response.clone();
  void (async () => {
    let message: string | null = null;
    try {
      const body = (await copy.json()) as { error?: unknown; details?: unknown };
      message = typeof body.error === "string" ? body.error : null;
      if (Array.isArray(body.details)) message = [message, ...body.details].filter(Boolean).join("; ");
    } catch {
      // Not JSON: no message.
    }
    if (response.status === 429) {
      const limit = Number(response.headers.get("x-ratelimit-limit")) || 0;
      // The policy with this limit (comment posts are the only 10-an-hour one).
      const policy = route.startsWith("/api/comments")
        ? RATE_LIMITS.comment
        : (Object.values(RATE_LIMITS).find((p) => p.limit === limit) ?? null);
      analytics.trackUser(user, "rate_limited", {
        limiter: policy?.name ?? "unknown",
        route,
        limit,
        window_s: policy?.windowSeconds ?? 0,
      });
    } else if (response.status === 400) {
      analytics.trackUser(user, "validation_failed", { route, method: req.method, message: message ?? "Bad request" });
    } else {
      analytics.trackUser(user, "api_error", { route, method: req.method, status: response.status, message });
    }
  })().catch((error: unknown) => console.warn("[analytics] request outcome failed:", (error as Error).message));
}

/** PostHog "auth_rejected_banned": a banned user tried to use the API. */
export function trackBannedRequest(req: Request, user: AnalyticsUser): void {
  getAnalytics().trackUser(user, "auth_rejected_banned", { route: routeOf(req), method: req.method });
}

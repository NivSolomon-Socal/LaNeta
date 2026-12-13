import { claimOnce, getAnalytics } from "@laneta/analytics";
import { getSharedRedisClient } from "@laneta/redis";

export { getAnalytics };

/** One user_logged_in per Clerk session per hour (laneta-server: `posthog:logged_in:<sessionId>`, 1 h). */
const LOGIN_TTL_SECONDS = 3600;

/**
 * The Clerk session id (`sid` claim) of the request's bearer token. withAuth has
 * already verified the token, so this only reads the claim; it is never used to trust anything.
 */
export function sessionIdFromRequest(req: Request): string | null {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const sid = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sid?: unknown }).sid;
    return typeof sid === "string" && sid ? sid : null;
  } catch {
    return null;
  }
}

/**
 * Sends user_logged_in the first time a session is seen. Fire and forget: it never
 * delays or fails the request. No session id or no Redis: skipped, as in laneta-server.
 */
export function trackLoginOnce(req: Request, user: { id: string; subscription?: { name: string } | null }): void {
  const sessionId = sessionIdFromRequest(req);
  if (!sessionId) return;
  void claimOnce(getSharedRedisClient(), `posthog:logged_in:${sessionId}`, LOGIN_TTL_SECONDS).then((first) => {
    if (first) getAnalytics().track(user.id, "user_logged_in", { subscription: user.subscription?.name ?? "free" });
  });
}

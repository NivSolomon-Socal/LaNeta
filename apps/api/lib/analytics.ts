import {
  claimOnce,
  daysSince,
  getAnalytics,
  identifyUser,
  onceEvery,
  type AdminEventMap,
  type AdminEventName,
  type AnalyticsUser,
  type EventMap,
  type UserEventName,
} from "@laneta/analytics";
import { getSharedRedisClient } from "@laneta/redis";
import type { AuthContext } from "./auth";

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

type LoginUser = AnalyticsUser & { lastSignedInAt?: Date | string | null } & Parameters<typeof identifyUser>[1];

/**
 * Sends user_logged_in the first time a session is seen, and refreshes the person
 * profile with it. Fire and forget: it never delays or fails the request. No session
 * id or no Redis: skipped, as in laneta-server.
 */
export function trackLoginOnce(req: Request, user: LoginUser): void {
  const sessionId = sessionIdFromRequest(req);
  if (!sessionId) return;
  void claimOnce(getSharedRedisClient(), `posthog:logged_in:${sessionId}`, LOGIN_TTL_SECONDS).then((first) => {
    if (!first) return;
    const analytics = getAnalytics();
    identifyUser(analytics, user);
    analytics.trackUser(user, "user_logged_in", {
      session_id: sessionId,
      days_since_last_login: daysSince(user.lastSignedInAt),
    });
  });
}

/**
 * Sends a view event at most once per user and `itemKey` every 10 minutes (catalog
 * rule 6: odds and top-events pages poll). Fire and forget.
 */
export function trackView<E extends UserEventName>(user: AnalyticsUser, event: E, itemKey: string, properties: EventMap[E]): void {
  onceEvery(getSharedRedisClient(), `${event}:${user.id}:${itemKey}`, () => getAnalytics().trackUser(user, event, properties));
}

/** The signed-in person of a request, or null for the internal API key and pending users. */
export function signedInUser(auth: AuthContext): Extract<AuthContext, { kind: "user" }>["user"] | null {
  return auth.kind === "user" ? auth.user : null;
}

/** Sends an admin action: the admin (null for the internal API key) and the user it was done to. */
export function trackAdmin<E extends AdminEventName>(
  auth: AuthContext,
  target: { id: string; email?: string | null } | null,
  event: E,
  properties: AdminEventMap[E],
): void {
  getAnalytics().trackAdmin(signedInUser(auth), target, event, properties);
}

/** The search params of a request as a plain object (admin list filters). */
export function queryFilters(req: Request, omit: string[] = ["page", "limit", "format"]): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const [key, value] of new URL(req.url).searchParams) if (!omit.includes(key)) filters[key] = value;
  return filters;
}

/** The user fields every event's common properties come from. */
export const PERSON_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
  createdAt: true,
  onboardingCompleted: true,
  signupMethod: true,
  subscription: { select: { name: true } },
} as const;

/** A user by id, with the fields events name them by (deleted users included), or null. */
export async function findPerson(id: string | null | undefined): Promise<AnalyticsUser | null> {
  if (!id) return null;
  const { prisma } = await import("@laneta/db");
  return prisma.user.findUnique({ where: { id }, select: PERSON_SELECT });
}

/** PostHog "welcome_email_sent" once the signup emails report the welcome email as sent. */
export function trackWelcomeEmail(user: AnalyticsUser, signupMethod: string, result: { welcome: boolean | "pending" }): void {
  if (result.welcome === true) getAnalytics().trackUser({ ...user, signupMethod }, "welcome_email_sent", { signup_method: signupMethod });
}

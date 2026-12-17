import { verifyToken } from "@clerk/backend";
import { withAuditEvents } from "@laneta/core/admin";
import { findAuthUserByClerkId, missingOnboardingFields, type AuthUser } from "@laneta/core/users";
import type { Role } from "@laneta/db";
import { authorizedParties } from "./clerk";
import { hasValidApiKey } from "./api-key";
import { jsonError } from "./http";

/**
 * Per-route auth wrappers (Node runtime, not edge middleware), replacing
 * laneta-server's requireAuthentication + attachUser + requireRole + allowInternalApiKey.
 */

export type AuthContext =
  | { kind: "user"; clerkId: string; user: AuthUser }
  // Signed in with Clerk, but no row in our database yet (only with allowMissingUser).
  | { kind: "pending"; clerkId: string; user: null }
  // X-API-Key matched INTERNAL_API_KEY; acts as superadmin.
  | { kind: "internal" };

type HandlerContext = { params: Promise<Record<string, string | string[]>> };
type AuthedHandler<C extends AuthContext> = (req: Request, auth: C, ctx: HandlerContext) => Promise<Response>;
type RouteHandler = (req: Request, ctx: HandlerContext) => Promise<Response>;

interface AuthOptions {
  /** Accept X-API-Key as an alternative to a Clerk session (internal jobs). */
  allowApiKey?: boolean;
  /** Let Clerk-signed-in users through even if they have no database row yet. */
  allowMissingUser?: boolean;
  /**
   * Let users through whose onboarding isn't done or who lack a required field
   * (missingOnboardingFields). Only for the routes onboarding itself needs
   * (/user/me, /user/onboarding, /user/tracking) and for admin routes (withRole).
   * Every other player route answers them 403 "Onboarding incomplete".
   */
  allowIncomplete?: boolean;
}

/** Body of the 403 for a player who must finish onboarding first; the client redirects on it. */
export const ONBOARDING_INCOMPLETE_ERROR = "Onboarding incomplete";

function onboardingIncomplete(missingFields: string[]): Response {
  return Response.json({ success: false, error: ONBOARDING_INCOMPLETE_ERROR, missingFields }, { status: 403 });
}

/** No key to verify tokens with: a server misconfiguration (500), not a bad token (401). */
const MISCONFIGURED = Symbol("misconfigured");

/**
 * How session tokens are verified:
 * - CLERK_JWT_KEY (the instance's PEM public key, Dashboard → API keys → JWT public key):
 *   checked locally, no network call to Clerk. Preferred in deployed environments.
 *   A PEM stored on one line with literal "\n" works; Clerk's SDK strips them.
 * - otherwise CLERK_SECRET_KEY: Clerk's SDK fetches the instance's public keys (JWKS) and caches them.
 * CLERK_SECRET_KEY is still needed elsewhere (the /me fallback and the webhook call Clerk's API).
 */
function tokenKey(): { jwtKey: string } | { secretKey: string } | null {
  const jwtKey = process.env.CLERK_JWT_KEY?.trim();
  if (jwtKey) return { jwtKey };
  const secretKey = process.env.CLERK_SECRET_KEY;
  return secretKey ? { secretKey } : null;
}

/**
 * Returns the Clerk user id from a valid `Authorization: Bearer <token>`, else null.
 * The scheme name is case-insensitive (RFC 9110 §11.1), so "bearer" works too.
 */
async function verifyBearer(req: Request): Promise<string | null | typeof MISCONFIGURED> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  if (!token) return null;
  const key = tokenKey();
  if (!key) {
    console.error("[auth] neither CLERK_JWT_KEY nor CLERK_SECRET_KEY is set");
    return MISCONFIGURED;
  }
  try {
    const payload = await verifyToken(token, { ...key, authorizedParties: authorizedParties() });
    return payload.sub ?? null;
  } catch (error) {
    console.warn("[auth] token verification failed:", (error as Error).message);
    return null;
  }
}


/**
 * `auth.kind` is "pending" only when `allowMissingUser` is set. A signed-in user who
 * hasn't finished onboarding, or lacks a required field, gets 403 "Onboarding
 * incomplete" with `missingFields`, unless `allowIncomplete` is set.
 */
export function withAuth(handler: AuthedHandler<AuthContext>, options: AuthOptions = {}): RouteHandler {
  return async (req, ctx) => {
    if (options.allowApiKey && hasValidApiKey(req)) {
      return handler(req, { kind: "internal" }, ctx);
    }

    const clerkId = await verifyBearer(req);
    // Same { success, error } body as every other API error, not Next.js's default 500 page.
    if (clerkId === MISCONFIGURED) return jsonError(500, "Authentication is not configured");
    if (!clerkId) return jsonError(401, "Unauthorized - authentication required");

    const user = await findAuthUserByClerkId(clerkId);
    // A soft-deleted row keeps its Clerk id; a still-valid token must not get back in.
    if (user && user.status !== "ACTIVE") return jsonError(401, "Unauthorized - account deleted");
    if (user?.isBanned) return jsonError(403, "Your account has been suspended");
    if (user) {
      if (!options.allowIncomplete) {
        const missingFields = missingOnboardingFields(user);
        if (missingFields.length > 0) return onboardingIncomplete(missingFields);
      }
      return handler(req, { kind: "user", clerkId, user }, ctx);
    }

    if (options.allowMissingUser) return handler(req, { kind: "pending", clerkId, user: null }, ctx);
    return jsonError(401, "Unauthorized - user not found");
  };
}

/**
 * Requires one of `roles`. Internal API key requests (when allowed) pass as superadmin.
 * The onboarding requirement doesn't apply: admins and support staff aren't players.
 */
export function withRole(
  roles: readonly Role[],
  handler: AuthedHandler<Extract<AuthContext, { kind: "user" | "internal" }>>,
  options: Pick<AuthOptions, "allowApiKey"> = {},
): RouteHandler {
  return withAuth(async (req, auth, ctx) => {
    if (auth.kind === "pending") return jsonError(401, "Unauthorized - user not found");
    if (auth.kind === "user" && !roles.includes(auth.user.role)) {
      return jsonError(403, "Forbidden - insufficient role");
    }
    // audit:action events for the AuditLog rows this request writes go out once it
    // has finished (its transactions committed), and only for a successful response.
    return withAuditEvents(() => handler(req, auth, ctx), (res) => res.ok);
  }, { allowApiKey: options.allowApiKey, allowIncomplete: true });
}

/** Internal-only endpoints: X-API-Key required, no Clerk session accepted. */
export function withApiKey(handler: RouteHandler): RouteHandler {
  return async (req, ctx) => (hasValidApiKey(req) ? handler(req, ctx) : jsonError(401, "Unauthorized"));
}

/**
 * For public routes that personalise their answer: the database id of the
 * signed-in, active user, or null for anyone else (no token, a bad token, no
 * row, a deleted account). Never fails the request.
 */
export async function optionalUserId(req: Request): Promise<string | null> {
  const clerkId = await verifyBearer(req);
  if (!clerkId || clerkId === MISCONFIGURED) return null;
  const user = await findAuthUserByClerkId(clerkId);
  return user && user.status === "ACTIVE" ? user.id : null;
}

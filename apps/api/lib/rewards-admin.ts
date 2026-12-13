import type { Role } from "@laneta/db";
import { auditLogWriter, type RewardsAudit } from "@laneta/core/rewards";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { checkRateLimit, clientIp, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

/** laneta-server's requireRole('admin', 'superadmin') on /api/admin/rewards. No internal API key (it had no user there and answered 401). */
const ADMIN_ROLES: readonly Role[] = ["admin", "superadmin"];

type AdminUser = { id: string };
type RouteContext = { params: Promise<Record<string, string | string[] | undefined>> };

/**
 * The audit writer for one request: every write below records an AuditLog row
 * (admin id, request IP, action, target, details) in the change's transaction.
 */
export function rewardsAudit(req: Request, admin: AdminUser): RewardsAudit {
  const ip = clientIp(req);
  return auditLogWriter({ adminId: admin.id, ipAddress: ip === "unknown" ? null : ip });
}

/**
 * An admin-only route: signed-in admin or superadmin (401 / 403 otherwise),
 * unexpected errors logged and answered 500 with `failMessage`. Writes (every method
 * except GET and HEAD) are limited to 10 a minute per admin (the `sensitive` policy,
 * shared with the other admin actions), answered 429 with Retry-After.
 */
export function adminRewardsRoute(
  label: string,
  failMessage: string,
  handler: (req: Request, admin: AdminUser, ctx: RouteContext) => Promise<Response>,
) {
  return withRole(ADMIN_ROLES, async (req, auth, ctx) => {
    if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
    let headers: Record<string, string> = {};
    if (req.method !== "GET" && req.method !== "HEAD") {
      const limit = await checkRateLimit(req, RATE_LIMITS.sensitive, `user:${auth.user.id}`);
      if (limit.blocked) return limit.blocked;
      headers = limit.headers;
    }
    try {
      return withHeaders(await handler(req, auth.user, ctx as RouteContext), headers);
    } catch (error) {
      console.error(`[admin/rewards/${label}] failed:`, error);
      return jsonError(500, failMessage);
    }
  });
}

export async function readBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

export async function routeId(ctx: RouteContext): Promise<string> {
  const { id } = await ctx.params;
  return typeof id === "string" ? id : "";
}

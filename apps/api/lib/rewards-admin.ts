import type { Role } from "@laneta/db";
import { recordAdminAction } from "@laneta/core/admin";
import type { RewardsAudit } from "@laneta/core/rewards";
import { auditIp } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

/** laneta-server's requireRole('admin', 'superadmin') on /api/admin/rewards. No internal API key (it had no user there and answered 401). */
const ADMIN_ROLES: readonly Role[] = ["admin", "superadmin"];

type AdminUser = { id: string };
type RouteContext = { params: Promise<Record<string, string | string[] | undefined>> };

/**
 * The admin audit entry for each write: an AuditLog row in the write's own
 * transaction (admin id, client IP), so a change and its entry commit together.
 */
export function rewardsAudit(req: Request, admin: AdminUser): RewardsAudit {
  const actor = { adminId: admin.id, ipAddress: auditIp(req) };
  return (tx, action) => recordAdminAction(tx, actor, action);
}

/**
 * An admin-only route: signed-in admin or superadmin (401 / 403 otherwise),
 * unexpected errors logged and answered 500 with `failMessage`.
 */
export function adminRewardsRoute(
  label: string,
  failMessage: string,
  handler: (req: Request, admin: AdminUser, ctx: RouteContext) => Promise<Response>,
) {
  return withRole(ADMIN_ROLES, async (req, auth, ctx) => {
    if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
    try {
      return await handler(req, auth.user, ctx as RouteContext);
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

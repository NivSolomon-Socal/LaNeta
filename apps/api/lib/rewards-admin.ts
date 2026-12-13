import type { Role } from "@laneta/db";
import { auditLogWriter, type RewardsAudit } from "@laneta/core/rewards";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { clientIp } from "@/lib/rate-limit";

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
 * unexpected errors logged and answered 500 with `failMessage`. No per-admin rate
 * limit, as in laneta-server, which limited only the Tremendous payout routes:
 * reviewing claims or toggling tasks in bulk must not hit 429 (user's decision,
 * 2026-12-13). The global `/api/*` limit in proxy.ts still applies.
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

import { changeUserRole } from "@laneta/core/admin";
import { adminActor, readJson, routeId, SUPERADMIN } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { RATE_LIMITS, withUserRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/users/:id/role { role } — superadmins. Same errors as
 * laneta-server, plus 400 "Cannot demote the last superadmin".
 * Rate limited to 10 per minute per admin (laneta-server's sensitiveRateLimit).
 */
export const PATCH = withRole(
  SUPERADMIN,
  withUserRateLimit(RATE_LIMITS.sensitive, async (req, auth, ctx) => {
    try {
      const body = (await readJson(req)) as { role?: unknown } | null;
      const result = await changeUserRole(adminActor(req, auth), await routeId(ctx), body?.role);
      switch (result.status) {
        case "invalid_role":
          return jsonError(400, "Invalid role. Must be: user, admin, superadmin");
        case "own_role":
          return jsonError(400, "Cannot change your own role");
        case "not_found":
          return jsonError(404, "User not found");
        case "last_superadmin":
          return jsonError(400, "Cannot demote the last superadmin");
        case "updated":
          return Response.json(result.user);
      }
    } catch (error) {
      console.error("[admin/users/:id/role] failed:", error);
      return jsonError(500, "Failed to update role");
    }
  }),
  { allowApiKey: true },
);

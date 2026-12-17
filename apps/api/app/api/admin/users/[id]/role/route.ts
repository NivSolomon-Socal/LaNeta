import { changeUserRole } from "@laneta/core/admin";
import { adminActor, readJson, routeId, SUPERADMIN, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { findPerson, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/users/:id/role { role } — superadmins. Same errors as
 * laneta-server, plus 400 "Cannot demote the last superadmin".
 * Sensitive rate limit (10 a minute per admin), as in laneta-server.
 */
export const PATCH = withRole(
  SUPERADMIN,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const body = (await readJson(req)) as { role?: unknown } | null;
      const targetId = await routeId(ctx);
      const before = await findPerson(targetId);
      const result = await changeUserRole(adminActor(req, auth), targetId, body?.role);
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
          // PostHog "admin_user_role_changed": old and new role.
          trackAdmin(auth, before, "admin_user_role_changed", { role_from: before?.role ?? "unknown", role_to: String(body?.role) });
          return Response.json(result.user);
      }
    } catch (error) {
      console.error("[admin/users/:id/role] failed:", error);
      return jsonError(500, "Failed to update role");
    }
  }),
  { allowApiKey: true },
);

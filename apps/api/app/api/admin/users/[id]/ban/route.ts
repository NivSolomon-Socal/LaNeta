import { setUserBan } from "@laneta/core/admin";
import { ADMIN_ROLES, adminActor, readJson, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { findPerson, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/users/:id/ban { isBanned } — admins. Same errors as
 * laneta-server; changed: admins can be unbanned (only banning them is refused).
 */
export const PATCH = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const body = (await readJson(req)) as { isBanned?: unknown } | null;
      if (typeof body?.isBanned !== "boolean") return jsonError(400, "isBanned must be a boolean");

      const targetId = await routeId(ctx);
      const result = await setUserBan(adminActor(req, auth), targetId, body.isBanned);
      if (result.status === "own_account") return jsonError(400, "Cannot ban yourself");
      if (result.status === "not_found") return jsonError(404, "User not found");
      if (result.status === "staff") return jsonError(400, "Cannot ban admin users");
      // PostHog "admin_user_banned" / "admin_user_unbanned": who did it and to whom.
      trackAdmin(auth, await findPerson(targetId), body.isBanned ? "admin_user_banned" : "admin_user_unbanned", {});
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/users/:id/ban] failed:", error);
      return jsonError(500, "Failed to update ban status");
    }
  },
  { allowApiKey: true },
);

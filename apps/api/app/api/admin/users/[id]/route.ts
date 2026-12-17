import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { checkUserDelete, getUserDetail, softDeleteUser } from "@laneta/core/admin";
import { ADMIN_ROLES, adminActor, routeId, SUPERADMIN, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { clerkClient, withClerkRetry } from "@/lib/clerk";
import { jsonError } from "@/lib/http";
import { forgetUser } from "@laneta/analytics";
import { findPerson, getAnalytics, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/users/:id — admins. 404 for unknown or deleted users. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth, ctx) => {
    try {
      const user = await getUserDetail(await routeId(ctx));
      if (!user) return jsonError(404, "User not found");
      trackAdmin(auth, { id: user.id, email: user.email }, "admin_user_viewed", {});
      return Response.json(user);
    } catch (error) {
      console.error("[admin/users/:id] detail failed:", error);
      return jsonError(500, "Failed to get user detail");
    }
  },
  { allowApiKey: true },
);

/**
 * DELETE /api/admin/users/:id — superadmins. Deletes the Clerk account (brief
 * Clerk errors retried; a 404 counts as done, also when a retried delete already
 * went through; any other Clerk error → 502), then soft-deletes the user like
 * Clerk's user.deleted webhook (laneta-server hard-deleted).
 * Sensitive rate limit (10 a minute per admin), as in laneta-server.
 */
export const DELETE = withRole(
  SUPERADMIN,
  withAdminRateLimit(async (req, auth, ctx) => {
    const actor = adminActor(req, auth);
    try {
      const check = await checkUserDelete(actor, await routeId(ctx));
      if (check.status === "own_account") return jsonError(400, "Cannot delete yourself");
      if (check.status === "not_found") return jsonError(404, "User not found");
      if (check.status === "staff") return jsonError(400, "Cannot delete admin users");

      try {
        await withClerkRetry(() => clerkClient().users.deleteUser(check.target.clerkId));
      } catch (error) {
        if (!(isClerkAPIResponseError(error) && error.status === 404)) {
          console.error(`[admin/users/:id] Clerk delete failed for ${check.target.id}:`, error);
          return jsonError(502, "Failed to delete user from auth provider");
        }
      }
      const target = await findPerson(check.target.id);
      await softDeleteUser(actor, check.target);
      // PostHog: "admin_user_deleted" under the admin, and the deleted user's own record
      // (erased from PostHog with their events when person deletion is configured).
      trackAdmin(auth, check.target, "admin_user_deleted", {});
      if (target) void forgetUser(getAnalytics(), target, "admin");
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/users/:id] delete failed:", error);
      return jsonError(500, "Failed to delete user");
    }
  }),
  { allowApiKey: true },
);

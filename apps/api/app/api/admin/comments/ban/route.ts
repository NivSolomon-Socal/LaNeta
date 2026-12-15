import { banFromComments } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { findPerson, getAnalytics, signedInUser, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/comments/ban { userId, reason?, durationDays? } — admins; no
 * durationDays = permanent. Changed: an unknown or deleted user is a 404, a
 * bad durationDays a 400 (both were 500s).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const body = ((await readJson(req)) ?? {}) as { userId?: unknown; reason?: unknown; durationDays?: unknown };
      if (typeof body.userId !== "string" || !body.userId) return jsonError(400, "userId required");
      const { durationDays } = body;
      if (durationDays != null && (typeof durationDays !== "number" || !Number.isFinite(durationDays) || durationDays <= 0)) {
        return jsonError(400, "durationDays must be a positive number");
      }
      const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason : undefined;

      const result = await banFromComments(adminActor(req, auth), {
        userId: body.userId,
        reason,
        durationDays: typeof durationDays === "number" ? durationDays : undefined,
      });
      if (result.status === "not_found") return jsonError(404, "User not found");
      // PostHog: "admin_comment_user_banned" under the admin, "user_comment_banned" under the banned user.
      const until = typeof durationDays === "number" ? new Date(Date.now() + durationDays * 86_400_000).toISOString() : null;
      const target = await findPerson(body.userId);
      const admin = signedInUser(auth);
      trackAdmin(auth, target, "admin_comment_user_banned", { reason: reason ?? null, until });
      if (target) {
        getAnalytics().trackUser(target, "user_comment_banned", {
          banned_by_user_id: admin?.id ?? null,
          banned_by_email: admin?.email ?? null,
          reason: reason ?? null,
        });
      }
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/comments/ban] failed:", error);
      return jsonError(500, "Failed to ban user");
    }
  }),
  { allowApiKey: true },
);

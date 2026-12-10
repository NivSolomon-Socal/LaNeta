import { setCommentStatus } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor, readJson, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/comments/:id/status { status: "active" | "removed" } — admins.
 * Replies under a removed comment stay. Changed: an unknown comment is a 404 (was a 500).
 */
export const PATCH = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const body = (await readJson(req)) as { status?: unknown } | null;
      const status = body?.status;
      if (status !== "active" && status !== "removed") return jsonError(400, "Invalid status");

      const label = auth.kind === "user" ? auth.user.email : "internal";
      if (!(await setCommentStatus(adminActor(req, auth), await routeId(ctx), status, label))) {
        return jsonError(404, "Comment not found");
      }
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/comments/:id/status] failed:", error);
      return jsonError(500, "Failed to update comment status");
    }
  },
  { allowApiKey: true },
);

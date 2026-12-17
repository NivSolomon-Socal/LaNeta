import { isEngagementSegment, listEngagementUsers } from "@laneta/core/admin";
import { archiveSegment, getSegment, updateSegment } from "@laneta/core/segments";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/segments/:segment — admins. :segment is one of the engagement
 * segments (active, cooling, dead): its users, paged { segment, total, page, limit,
 * totalPages, users } (?search, ?page, ?limit). Any other value is a saved segment's id
 * (in laneta-server those ids were unreachable behind the engagement route, which
 * answered 400 "Invalid segment").
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, _auth, ctx) => {
    const id = await routeParam(ctx, "id");
    if (isEngagementSegment(id)) {
      try {
        return Response.json(await listEngagementUsers(id, new URL(req.url).searchParams));
      } catch (error) {
        console.error("[admin/segments/:segment] users failed:", error);
        return jsonError(500, "Failed to get segment users");
      }
    }
    try {
      const segment = await getSegment(id);
      if (!segment) return jsonError(404, "Segment not found");
      return Response.json(segment);
    } catch (error) {
      console.error("[admin/segments/:id] get failed:", error);
      return jsonError(500, "Failed to get segment");
    }
  },
  { allowApiKey: true },
);

/** PATCH /api/admin/segments/:id — admins, rate limited. Campaigns already made from it are not changed. */
export const PATCH = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await updateSegment(adminActor(req, auth), await routeParam(ctx, "id"), await readJson(req));
      const failure = outcomeError(result, "Segment not found");
      if (failure) return failure;
      return Response.json("segment" in result ? result.segment : null);
    } catch (error) {
      console.error("[admin/segments/:id] update failed:", error);
      return jsonError(500, "Failed to update segment");
    }
  }),
  { allowApiKey: true },
);

/** DELETE /api/admin/segments/:id — admins, rate limited. Archives it (isArchived); the row stays. */
export const DELETE = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await archiveSegment(adminActor(req, auth), await routeParam(ctx, "id"));
      const failure = outcomeError(result, "Segment not found");
      if (failure) return failure;
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/segments/:id] archive failed:", error);
      return jsonError(500, "Failed to archive segment");
    }
  }),
  { allowApiKey: true },
);

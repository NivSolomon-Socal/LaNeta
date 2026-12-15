import { getEngagementCounts } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/segments — admins. The engagement segments' user counts
 * { active, cooling, dead, total }, what the admin app reads. Saved segments
 * (?type=custom and the write routes) come with the campaign feature.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      trackAdmin(auth, null, "admin_engagement_segments_viewed", { segment: null });
      return Response.json(await getEngagementCounts());
    } catch (error) {
      console.error("[admin/segments] counts failed:", error);
      return jsonError(500, "Failed to get segment counts");
    }
  },
  { allowApiKey: true },
);

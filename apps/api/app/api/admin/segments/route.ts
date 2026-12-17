import { csvFilename, getEngagementCounts, wantsCsv } from "@laneta/core/admin";
import { createSegment, listSegments, segmentsCsv } from "@laneta/core/segments";
import { ADMIN_ROLES, adminActor, csvResponse, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/segments — admins. Two lists share this path:
 * - default: the engagement segments' user counts { active, cooling, dead, total }
 *   (what the admin app reads; in laneta-server this shadowed the saved-segment list);
 * - ?type=custom: the saved segments { page, limit, total, totalPages, items }, with
 *   laneta-server's filters and ?format=csv (every matching segment, not the page).
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    const params = new URL(req.url).searchParams;
    if (params.get("type") === "custom") {
      try {
        const csv = wantsCsv(params);
        const result = await listSegments(params, undefined, { csv });
        if (csv) return csvResponse(segmentsCsv(result.items), csvFilename("segments"));
        return Response.json(result);
      } catch (error) {
        console.error("[admin/segments] list failed:", error);
        return jsonError(500, "Failed to list segments");
      }
    }
    try {
      return Response.json(await getEngagementCounts());
    } catch (error) {
      console.error("[admin/segments] counts failed:", error);
      return jsonError(500, "Failed to get segment counts");
    }
  },
  { allowApiKey: true },
);

/**
 * POST /api/admin/segments { name, description?, audienceType, audienceConfig } — admins,
 * rate limited. ?previewCount=true also counts the audience and caches it.
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const withCount = new URL(req.url).searchParams.get("previewCount") === "true";
      const result = await createSegment(adminActor(req, auth), (await readJson(req)) as unknown, { withCount });
      const failure = outcomeError(result, "Segment not found");
      if (failure) return failure;
      return Response.json("segment" in result ? result.segment : null, { status: 201 });
    } catch (error) {
      console.error("[admin/segments] create failed:", error);
      return jsonError(500, "Failed to create segment");
    }
  }),
  { allowApiKey: true },
);

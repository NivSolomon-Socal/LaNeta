import { createSegment } from "@laneta/core/segments";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/segments/from-config { name, description?, audienceType, audienceConfig }
 * — admins, rate limited. Like POST /api/admin/segments with the count always taken
 * (the editor's "save this audience as a segment").
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const result = await createSegment(adminActor(req, auth), await readJson(req), { withCount: true, action: "segment.create_from_config" });
      const failure = outcomeError(result, "Segment not found");
      if (failure) return failure;
      return Response.json("segment" in result ? result.segment : null, { status: 201 });
    } catch (error) {
      console.error("[admin/segments/from-config] failed:", error);
      return jsonError(500, "Failed to save segment");
    }
  }),
  { allowApiKey: true },
);

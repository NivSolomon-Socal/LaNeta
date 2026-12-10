import { previewAudience, validateAudienceConfig } from "@laneta/core/campaigns";
import { ADMIN_ROLES, readJson } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/audience/preview { audienceType, audienceConfig } — admins. { count, sample }; sends nothing. */
export const POST = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      const body = ((await readJson(req)) ?? {}) as { audienceType?: string; audienceConfig?: Record<string, unknown> };
      if (!body.audienceType) return jsonError(400, "audienceType is required");
      const problem = validateAudienceConfig(body.audienceType, body.audienceConfig ?? {});
      if (problem) return jsonError(400, problem);
      return Response.json(await previewAudience(body.audienceType, body.audienceConfig ?? {}));
    } catch (error) {
      console.error("[admin/campaigns/audience/preview] failed:", error);
      return jsonError(500, "Failed to preview audience");
    }
  },
  { allowApiKey: true },
);

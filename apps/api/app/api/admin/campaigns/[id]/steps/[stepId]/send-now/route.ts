import { sendStepNow, CampaignQueueUnavailableError } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/campaigns/:id/steps/:stepId/send-now — admins, rate limited. Sends a
 * draft or scheduled step now: { success, created, enqueued }. 409 for other statuses
 * ("waiting" included) and for an empty audience (the step is then marked failed).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await sendStepNow(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"));
      const failure = outcomeError(result, "Step not found");
      if (failure) return failure;
      if (result.status !== "ok") return jsonError(500, "Failed to send step");
      return Response.json({ success: true, created: result.created, enqueued: result.enqueued });
    } catch (error) {
      if (error instanceof CampaignQueueUnavailableError) return jsonError(503, error.message);
      console.error("[admin/campaigns/:id/steps/:stepId/send-now] failed:", error);
      return jsonError(500, "Failed to send step");
    }
  }),
  { allowApiKey: true },
);

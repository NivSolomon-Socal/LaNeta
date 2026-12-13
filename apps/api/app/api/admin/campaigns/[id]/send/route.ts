import { sendCampaign, CampaignQueueUnavailableError } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/campaigns/:id/send — admins, rate limited. Sends step 1 now (draft or
 * scheduled): creates the recipients and hands them to the campaign dispatcher (the
 * default one leaves them "queued"; the worker delivers). Later steps go through
 * /steps/:stepId/send-now or their schedule.
 * { success, recipientsCreated, enqueued }. 409 when step 1 can't be sent or the
 * audience is empty (the step is then marked failed).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await sendCampaign(adminActor(req, auth), await routeParam(ctx, "id"));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      if (result.status !== "ok") return jsonError(500, "Failed to send campaign");
      return Response.json({ success: true, recipientsCreated: result.recipientsCreated, enqueued: result.enqueued });
    } catch (error) {
      if (error instanceof CampaignQueueUnavailableError) return jsonError(503, error.message);
      console.error("[admin/campaigns/:id/send] failed:", error);
      return jsonError(500, "Failed to send campaign");
    }
  }),
  { allowApiKey: true },
);

import { listCampaignTemplates } from "@laneta/core/campaigns";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/campaigns/templates/list — admins. { items }: the system templates a campaign can start from. */
export const GET = withRole(
  ADMIN_ROLES,
  async () => {
    try {
      return Response.json({ items: listCampaignTemplates() });
    } catch (error) {
      console.error("[admin/campaigns/templates/list] failed:", error);
      return jsonError(500, "Failed to list templates");
    }
  },
  { allowApiKey: true },
);

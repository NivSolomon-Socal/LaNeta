import { listSocialClaims, parseAdminPage } from "@laneta/core/rewards";
import { adminRewardsRoute } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

const STATUSES = ["pending", "verified", "rejected"] as const;

/** GET /api/admin/rewards/social-claims?status&page&limit — default pending, oldest first. Changed: an unknown status means pending (was 500), limit at most 200. */
export const GET = adminRewardsRoute("social-claims", "Failed to load social claims", async (req) => {
  const params = new URL(req.url).searchParams;
  const raw = params.get("status");
  const status = STATUSES.find((s) => s === raw) ?? "pending";
  const { page, limit } = parseAdminPage(params);
  return Response.json({ success: true, data: await listSocialClaims(status, page, limit) });
});

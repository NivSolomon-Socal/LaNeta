import { listPostSubmissions, parseAdminPage } from "@laneta/core/rewards";
import { adminRewardsRoute } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

const STATUSES = ["pending", "approved", "rejected", "all"] as const;

/** GET /api/admin/rewards/post-submissions?status&page&limit — default pending; "all" for every status; oldest first, as in laneta-server. */
export const GET = adminRewardsRoute("post-submissions", "Failed to load post submissions", async (req) => {
  const params = new URL(req.url).searchParams;
  const raw = params.get("status");
  const status = STATUSES.find((s) => s === raw) ?? "pending";
  const { page, limit } = parseAdminPage(params);
  return Response.json({ success: true, data: await listPostSubmissions(status, page, limit) });
});

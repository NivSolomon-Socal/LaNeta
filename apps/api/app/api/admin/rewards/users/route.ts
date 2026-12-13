import { listRewardsUsers, parseAdminPage } from "@laneta/core/rewards";
import { adminRewardsRoute } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/** GET /api/admin/rewards/users?search&page&limit — users with points, most first, with station progress. Changed: limit at most 200, bad paging falls back to defaults (was 500 / NaN). */
export const GET = adminRewardsRoute("users", "Failed to load rewards users", async (req) => {
  const params = new URL(req.url).searchParams;
  const { page, limit } = parseAdminPage(params);
  return Response.json({ success: true, data: await listRewardsUsers(params.get("search"), page, limit) });
});

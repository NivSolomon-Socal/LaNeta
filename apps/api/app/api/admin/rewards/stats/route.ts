import { getRewardsStats } from "@laneta/core/rewards";
import { adminRewardsRoute } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/** GET /api/admin/rewards/stats — totals, pending counts, top 10 earners, points and count per transaction type; points as numbers. */
export const GET = adminRewardsRoute("stats", "Failed to load rewards stats", async () =>
  Response.json({ success: true, data: await getRewardsStats() }),
);

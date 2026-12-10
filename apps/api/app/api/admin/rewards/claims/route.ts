import { listStationClaims, parseClaimListQuery } from "@laneta/core/rewards";
import { adminRewardsRoute } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/rewards/claims?status&stationId&userId&from&to&sortBy&sortDir&page&limit
 * Station claims, default status claimed (waiting), oldest claim first, with station, user and the Tremendous order.
 * Not yet: ?format=csv (with admin-core's CSV helper, #33) and the order's display fields (decorateOrder, with the Tremendous branch).
 */
export const GET = adminRewardsRoute("claims", "Failed to load claims", async (req) =>
  Response.json({ success: true, data: await listStationClaims(parseClaimListQuery(new URL(req.url).searchParams)) }),
);

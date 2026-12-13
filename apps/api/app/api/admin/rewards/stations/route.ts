import { createStation, listStationsWithStats, validateStationCreate } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/** GET /api/admin/rewards/stations — every station with stats { totalUnlocked, available, claimed, fulfilled }. */
export const GET = adminRewardsRoute("stations", "Failed to load stations", async () =>
  Response.json({ success: true, data: await listStationsWithStats() }),
);

/**
 * POST /api/admin/rewards/stations { name, pointsRequired, description?, prizeName?, prizeDetails?, sortOrder? } → 201.
 * 400 "name and pointsRequired are required" as in laneta-server. Changed: 409 when another station needs the same points (was 500).
 */
export const POST = adminRewardsRoute("stations", "Failed to create station", async (req, admin) => {
  const validation = validateStationCreate(await readBody(req));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await createStation(validation.data, rewardsAudit(req, admin));
  if (result.status === "duplicate") return jsonError(409, "A station with these pointsRequired already exists");
  return Response.json({ success: true, data: result.station }, { status: 201 });
});

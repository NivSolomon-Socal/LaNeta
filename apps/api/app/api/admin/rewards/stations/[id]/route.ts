import { deleteStation, updateStation, validateStationUpdate } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit, routeId } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/rewards/stations/:id — only the fields sent change. Changed: 400 for bad values, 404 unknown id, 409 duplicate pointsRequired (all were 500). */
export const PATCH = adminRewardsRoute("stations/:id", "Failed to update station", async (req, admin, ctx) => {
  const validation = validateStationUpdate(await readBody(req));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await updateStation(await routeId(ctx), validation.data, rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "Station not found");
  if (result.status === "duplicate") return jsonError(409, "A station with these pointsRequired already exists");
  return Response.json({ success: true, data: result.station });
});

/** DELETE /api/admin/rewards/stations/:id — 409 "Cannot delete station with N existing claims" (claimed or fulfilled), as in laneta-server; 404 unknown id (was 500). */
export const DELETE = adminRewardsRoute("stations/:id", "Failed to delete station", async (req, admin, ctx) => {
  const result = await deleteStation(await routeId(ctx), rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "Station not found");
  if (result.status === "has_claims") return jsonError(409, `Cannot delete station with ${result.claims} existing claims`);
  return Response.json({ success: true });
});

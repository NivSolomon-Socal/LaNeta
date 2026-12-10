import { updateTask, validateTaskUpdate } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit, routeId } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/rewards/tasks/:id { points?, isActive?, maxPerUser?, cooldownHours?, name?, description?, rules?, sortOrder? }
 * Only the fields sent change. Changed: bad values are 400 (laneta-server stored NaN or answered 500); unknown id 404 (was 500).
 */
export const PATCH = adminRewardsRoute("tasks/:id", "Failed to update reward task", async (req, admin, ctx) => {
  const validation = validateTaskUpdate(await readBody(req));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await updateTask(await routeId(ctx), validation.data, rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "Task not found");
  return Response.json({ success: true, data: result.task });
});

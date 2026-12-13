import { formatTask, getTasksForUser } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/rewards/tasks — every reward task (inactive ones too, as in
 * laneta-server) with the user's completedCount and isMaxed. Points are numbers.
 */
export const GET = withAuth(async (_req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  try {
    const tasks = await getTasksForUser(auth.user.id);
    return Response.json({ success: true, data: tasks.map(formatTask) });
  } catch (error) {
    console.error(`[rewards/tasks] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to load reward tasks");
  }
});

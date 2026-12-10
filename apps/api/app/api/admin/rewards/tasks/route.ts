import { listTasksForAdmin } from "@laneta/core/rewards";
import { adminRewardsRoute } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/** GET /api/admin/rewards/tasks — every task (inactive too) with _count.transactions; points as numbers. */
export const GET = adminRewardsRoute("tasks", "Failed to load reward tasks", async () =>
  Response.json({ success: true, data: await listTasksForAdmin() }),
);

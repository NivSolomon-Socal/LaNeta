import { formatProgress, getUserProgress } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/rewards/progress — total points, active stations with the user's status, and the next station. */
export const GET = withAuth(async (_req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  try {
    return Response.json({ success: true, data: formatProgress(await getUserProgress(auth.user.id)) });
  } catch (error) {
    console.error(`[rewards/progress] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to load progress");
  }
});

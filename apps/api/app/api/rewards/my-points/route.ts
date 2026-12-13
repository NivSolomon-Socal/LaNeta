import { formatTransactions, getUserTotalPoints, getUserTransactions, parsePaging } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/rewards/my-points?page=&limit= — total points and the point history,
 * newest first. page ≥ 1 (default 1), limit 1-50 (default 20); invalid values
 * fall back to the defaults (laneta-server answered 500 for non-numbers).
 */
export const GET = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  try {
    const paging = parsePaging(new URL(req.url).searchParams);
    const [totalPoints, page] = await Promise.all([
      getUserTotalPoints(auth.user.id),
      getUserTransactions(auth.user.id, paging),
    ]);
    return Response.json({ success: true, data: formatTransactions(totalPoints, page) });
  } catch (error) {
    console.error(`[rewards/my-points] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to load points");
  }
});

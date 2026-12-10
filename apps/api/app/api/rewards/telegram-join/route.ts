import { awardPoints, toPoints, validateTelegramJoin } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/rewards/telegram-join { username? } — awards the telegram_join task
 * once (the username is kept in the award's metadata). 200 { points,
 * totalPoints }; 409 "Already claimed or task inactive", as in laneta-server.
 * The seeded task is inactive, so this answers 409 until it is turned on.
 *
 * Changed: a username that isn't a string is a 400 (was 500); at most 100 characters.
 */
export const POST = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const validation = validateTelegramJoin(body);
  if (!validation.ok) return jsonError(400, validation.error);

  try {
    const result = await awardPoints({
      userId: auth.user.id,
      taskType: "telegram_join",
      dedupKey: `telegram_join:${auth.user.id}`,
      metadata: { username: validation.data.username },
      description: "Joined Telegram community",
    });
    if (!result) return jsonError(409, "Already claimed or task inactive");
    return Response.json({
      success: true,
      data: { points: toPoints(result.transaction.points), totalPoints: toPoints(result.totalPoints) },
    });
  } catch (error) {
    console.error(`[rewards/telegram-join] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to claim Telegram join");
  }
});

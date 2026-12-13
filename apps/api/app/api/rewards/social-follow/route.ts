import { claimSocialFollow, validateSocialFollow } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/rewards/social-follow { platform, username } — saves a pending
 * follow claim, one per user and platform; an admin verifies it later (points
 * are awarded then). 200 { data: claim }, 400 "Invalid platform" /
 * "Username is required", 409 "Already claimed for this platform" with
 * { data: { status } }, as in laneta-server.
 *
 * Changed: username at most 100 characters; two requests at the same moment
 * get 200 and 409 (laneta-server answered 500 to the second).
 */
export const POST = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const validation = validateSocialFollow(body);
  if (!validation.ok) return jsonError(400, validation.error);

  try {
    const { platform, username } = validation.data;
    const result = await claimSocialFollow(auth.user.id, platform, username);
    if (result.status === "already_claimed") {
      return Response.json(
        { success: false, error: "Already claimed for this platform", data: { status: result.claimStatus } },
        { status: 409 },
      );
    }
    return Response.json({ success: true, data: result.claim });
  } catch (error) {
    console.error(`[rewards/social-follow] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to claim social follow");
  }
});

import { removeFromWatchlist, updateTargetOdds, validateTargetOdds } from "@laneta/core/watchlist";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Params = Promise<Record<string, string | string[]>>;

/**
 * The selection from the URL. Next.js has already decoded the path segments once,
 * which matches the client's single encodeURIComponent. laneta-server decoded them
 * a second time, which broke names containing "%".
 */
async function selectionFrom(params: Params): Promise<{ eventId: string; selectionName: string }> {
  const { eventId, selectionName } = await params;
  return { eventId: String(eventId), selectionName: String(selectionName) };
}

/**
 * PATCH /api/watchlist/:eventId/:selectionName: set or clear the target odds.
 * Body: `{ targetOdds: number > 1 | null }`. 200 `{ success, updated }`, where
 * `updated` is 0 when the selection isn't watched (as in laneta-server).
 *
 * Not ported yet: PostHog "watchlist_target_odds_updated" (moves with analytics).
 */
export const PATCH = withAuth(
  async (req, auth, ctx) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonError(400, "Request body must be JSON");
    }

    const validation = validateTargetOdds(body);
    if (!validation.ok) return jsonError(400, validation.error);

    try {
      const { eventId, selectionName } = await selectionFrom(ctx.params);
      const updated = await updateTargetOdds(auth.user.id, eventId, selectionName, validation.data);
      return Response.json({ success: true, updated });
    } catch (error) {
      console.error(`[watchlist] update failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to update watchlist item");
    }
  },
  { allowMissingUser: true },
);

/**
 * DELETE /api/watchlist/:eventId/:selectionName: stop watching a selection.
 * 200 `{ success: true }`, also when it wasn't watched (as in laneta-server).
 *
 * Not ported yet: PostHog "watchlist_item_removed" (moves with analytics).
 */
export const DELETE = withAuth(
  async (_req, auth, ctx) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    try {
      const { eventId, selectionName } = await selectionFrom(ctx.params);
      await removeFromWatchlist(auth.user.id, eventId, selectionName);
      return Response.json({ success: true });
    } catch (error) {
      console.error(`[watchlist] remove failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to remove from watchlist");
    }
  },
  { allowMissingUser: true },
);

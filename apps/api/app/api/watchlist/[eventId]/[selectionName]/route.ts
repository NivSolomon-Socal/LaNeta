import {
  countUpcomingWatchlistItems,
  findWatchlistItem,
  removeFromWatchlist,
  updateTargetOdds,
  validateTargetOdds,
} from "@laneta/core/watchlist";
import { getAnalytics } from "@/lib/analytics";
import type { AuthUser } from "@laneta/core/users";
import type { WatchlistItem } from "@laneta/db";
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
 * PostHog: "watchlist_target_odds_set" (none before), "watchlist_target_odds_updated" (old and
 * new target) or "watchlist_target_odds_cleared", naming the event and selection.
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
      const before = await findWatchlistItem(auth.user.id, eventId, selectionName);
      const updated = await updateTargetOdds(auth.user.id, eventId, selectionName, validation.data);
      if (updated > 0 && before) trackTargetChange(auth.user, before, validation.data);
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
 * PostHog: "watchlist_item_removed" (the item, its odds when added, hours watched, list size
 * after), or "watchlist_item_remove_failed" when it wasn't watched.
 */
export const DELETE = withAuth(
  async (_req, auth, ctx) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    try {
      const { eventId, selectionName } = await selectionFrom(ctx.params);
      const before = await findWatchlistItem(auth.user.id, eventId, selectionName);
      const removed = await removeFromWatchlist(auth.user.id, eventId, selectionName);
      const analytics = getAnalytics();
      if (removed > 0 && before) {
        analytics.trackUser(auth.user, "watchlist_item_removed", {
          event_id: eventId,
          event_name: before.eventName,
          sport_code: before.sportCode,
          selection_name: selectionName,
          odds_when_added: before.initialOdds,
          target_odds: before.targetOdds,
          hours_watched: Math.round(((Date.now() - before.createdAt.getTime()) / 3_600_000) * 10) / 10,
          watchlist_size_after: await countUpcomingWatchlistItems(auth.user.id).catch(() => -1),
          channel: "web",
        });
      } else {
        analytics.trackUser(auth.user, "watchlist_item_remove_failed", { event_id: eventId, selection_name: selectionName, reason: "not_found" });
      }
      return Response.json({ success: true });
    } catch (error) {
      console.error(`[watchlist] remove failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to remove from watchlist");
    }
  },
  { allowMissingUser: true },
);

/** The PostHog event for a target-odds change: set, updated (old and new) or cleared. */
function trackTargetChange(user: AuthUser, before: WatchlistItem, target: number | null): void {
  const analytics = getAnalytics();
  const ref = { event_id: before.eventId, event_name: before.eventName, sport_code: before.sportCode, selection_name: before.selectionName };
  if (target === null) {
    analytics.trackUser(user, "watchlist_target_odds_cleared", { ...ref, target_odds_from: before.targetOdds });
  } else if (before.targetOdds === null) {
    analytics.trackUser(user, "watchlist_target_odds_set", { ...ref, target_odds_to: target, current_odds: before.initialOdds });
  } else {
    analytics.trackUser(user, "watchlist_target_odds_updated", {
      ...ref,
      target_odds_from: before.targetOdds,
      target_odds_to: target,
      current_odds: before.initialOdds,
    });
  }
}

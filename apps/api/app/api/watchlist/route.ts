import {
  ALREADY_STARTED_ERROR,
  MAX_WATCHLIST_ITEMS,
  addToWatchlist,
  countUpcomingWatchlistItems,
  deleteWatchlistItems,
  findWatchlistItem,
  getWatchlist,
  validateAddToWatchlist,
} from "@laneta/core/watchlist";
import type { AuthUser } from "@laneta/core/users";
import type { WatchlistItem } from "@laneta/db";
import { getAnalytics, trackView } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/watchlist: the user's watched selections, as laneta-server returned them:
 * `{ success, items, finished }`. `items` are events that haven't started, soonest
 * first; `finished` started in the last 24 hours. Older items are deleted in the
 * background (a failure is only logged).
 *
 * PostHog: "watchlist_viewed" (once per user every 10 minutes) and "watchlist_item_expired"
 * for each item cleaned up.
 */
export const GET = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    try {
      const { items, finished, expiredIds, expired } = await getWatchlist(auth.user.id);
      const user = auth.user;
      if (expiredIds.length > 0) {
        void deleteWatchlistItems(user.id, expiredIds)
          // A selection re-added meanwhile isn't deleted; then skip the events rather than guess which.
          .then((count) => trackExpired(user, count === expired.length ? expired : []))
          .catch((error: unknown) =>
            console.error("[watchlist] failed to clean up expired items:", (error as Error).message),
          );
      }
      const all = [...items, ...finished];
      trackView(user, "watchlist_viewed", "all", {
        items_count: items.length,
        finished_count: finished.length,
        event_ids: [...new Set(all.map((item) => item.eventId))],
        selections: all.map((item) => `${item.eventName} — ${item.selectionName}`),
      });
      return Response.json({ success: true, items, finished });
    } catch (error) {
      console.error(`[watchlist] fetch failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to fetch watchlist");
    }
  },
  // A signed-in user whose row doesn't exist yet gets laneta-server's 404, not 401.
  { allowMissingUser: true },
);

/**
 * POST /api/watchlist: watch a selection. Body: `{ eventId, eventName, sportCode,
 * selectionName, currentOdds, targetOdds?, startTime }`. 201 `{ success, item }`.
 * Same 400 errors as laneta-server, including "Watchlist limit reached (max 10)".
 *
 * Changed on purpose: the limit counts events that haven't started and only applies
 * to new selections, concurrent adds can't exceed it, an event that has started
 * can't be added ("Event has already started"), and adding a watched selection
 * again also updates its eventName and startTime.
 *
 * PostHog: "watchlist_item_added" (the event, selection, odds and list size after), or
 * "watchlist_item_add_failed" with the reason.
 */
export const POST = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonError(400, "Request body must be JSON");
    }

    const analytics = getAnalytics();
    const user = auth.user;
    const sent = (body ?? {}) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    const failed = (reason: "validation" | "limit_reached" | "already_started" | "not_found", details: string | null) =>
      analytics.trackUser(user, "watchlist_item_add_failed", {
        event_id: text(sent.eventId) ?? "",
        event_name: text(sent.eventName),
        sport_code: text(sent.sportCode),
        selection_name: text(sent.selectionName),
        reason,
        details,
      });

    const validation = validateAddToWatchlist(body);
    if (!validation.ok) {
      failed("validation", validation.error);
      return jsonError(400, validation.error);
    }

    try {
      const input = validation.data;
      const existing = await findWatchlistItem(user.id, input.eventId, input.selectionName);
      const result = await addToWatchlist(user.id, input);
      if (result.status === "limit_reached") {
        failed("limit_reached", `max ${MAX_WATCHLIST_ITEMS}`);
        return jsonError(400, `Watchlist limit reached (max ${MAX_WATCHLIST_ITEMS})`);
      }
      if (result.status === "already_started") {
        failed("already_started", ALREADY_STARTED_ERROR);
        return jsonError(400, ALREADY_STARTED_ERROR);
      }
      // The user was deleted between the auth check and the write.
      if (result.status === "not_found") {
        failed("not_found", null);
        return jsonError(404, "User not found");
      }
      const sizeAfter = await countUpcomingWatchlistItems(user.id).catch(() => -1);
      analytics.trackUser(user, "watchlist_item_added", {
        event_id: input.eventId,
        event_name: input.eventName,
        sport_code: input.sportCode,
        selection_name: input.selectionName,
        current_odds: input.currentOdds,
        target_odds: input.targetOdds ?? null,
        start_time: input.startTime.toISOString(),
        was_already_watched: existing !== null,
        watchlist_size_after: sizeAfter,
        channel: "web",
      });
      return Response.json({ success: true, item: result.item }, { status: 201 });
    } catch (error) {
      console.error(`[watchlist] add failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to add to watchlist");
    }
  },
  { allowMissingUser: true },
);

/** PostHog "watchlist_item_expired" for each item removed because its event is over. */
function trackExpired(user: AuthUser, items: WatchlistItem[]): void {
  const analytics = getAnalytics();
  for (const item of items) {
    analytics.trackUser(user, "watchlist_item_expired", {
      event_id: item.eventId,
      event_name: item.eventName,
      sport_code: item.sportCode,
      selection_name: item.selectionName,
      start_time: item.startTime.toISOString(),
    });
  }
}

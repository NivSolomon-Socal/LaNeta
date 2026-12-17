import {
  ALREADY_STARTED_ERROR,
  MAX_WATCHLIST_ITEMS,
  addToWatchlist,
  deleteWatchlistItems,
  getLatestPrices,
  getWatchlist,
  latestPriceKey,
  validateAddToWatchlist,
} from "@laneta/core/watchlist";
import { ODDS_CHANGE_THRESHOLD } from "@laneta/core/odds-watchlist";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/watchlist: the user's watched selections, as laneta-server returned them:
 * `{ success, items, finished }`. `items` are events that haven't started, soonest
 * first; `finished` started in the last 24 hours. Older items are deleted in the
 * background (a failure is only logged).
 *
 * Added (old clients ignore it): each item carries `currentOdds` and `snapshotAt`, the
 * newest price the odds-watchlist job saw (null before its first snapshot, or when the
 * prices can't be read: that doesn't fail the request), and the body
 * carries `limit` (most upcoming items) and `alertThreshold` (the move, in decimal odds,
 * that sends an alert), so the client doesn't copy those values.
 *
 * The odds check that alerts the user runs in apps/worker (jobs/odds-watchlist).
 */
export const GET = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    try {
      const { items, finished, expiredIds } = await getWatchlist(auth.user.id);
      if (expiredIds.length > 0) {
        void deleteWatchlistItems(auth.user.id, expiredIds).catch((error: unknown) =>
          console.error("[watchlist] failed to clean up expired items:", (error as Error).message),
        );
      }
      // Prices are an extra: if they can't be read, the list still loads, without them.
      let prices: Awaited<ReturnType<typeof getLatestPrices>> = new Map();
      try {
        prices = await getLatestPrices(items);
      } catch (error) {
        console.error(`[watchlist] latest prices failed for user ${auth.user.id}:`, error);
      }
      const withPrices = items.map((item) => ({
        ...item,
        ...(prices.get(latestPriceKey(item.eventId, item.selectionName)) ?? { currentOdds: null, snapshotAt: null }),
      }));
      return Response.json({
        success: true,
        items: withPrices,
        finished,
        limit: MAX_WATCHLIST_ITEMS,
        alertThreshold: ODDS_CHANGE_THRESHOLD,
      });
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
 * Not ported yet: PostHog "watchlist_item_added" (moves with analytics).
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

    const validation = validateAddToWatchlist(body);
    if (!validation.ok) return jsonError(400, validation.error);

    try {
      const result = await addToWatchlist(auth.user.id, validation.data);
      if (result.status === "limit_reached") {
        return jsonError(400, `Watchlist limit reached (max ${MAX_WATCHLIST_ITEMS})`);
      }
      if (result.status === "already_started") return jsonError(400, ALREADY_STARTED_ERROR);
      // The user was deleted between the auth check and the write.
      if (result.status === "not_found") return jsonError(404, "User not found");
      return Response.json({ success: true, item: result.item }, { status: 201 });
    } catch (error) {
      console.error(`[watchlist] add failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to add to watchlist");
    }
  },
  { allowMissingUser: true },
);

import { prisma, type PrismaClient, type WatchlistItem } from "@laneta/db";
import { DEFAULT_MARKET_TYPE, MARKET_TYPE_BY_SPORT } from "../odds-watchlist/check";
import type { OddsSelection } from "../odds-watchlist/extract";
import type { AddWatchlistInput } from "./validation";

/** Most selections one user can watch at a time (laneta-server MAX_WATCHLIST_ITEMS). */
export const MAX_WATCHLIST_ITEMS = 10;

/** Events that started longer ago than this are dropped from the watchlist. */
const FINISHED_KEEP_MS = 24 * 60 * 60 * 1000;

export interface WatchlistView {
  /** Events that haven't started yet, soonest first. */
  items: WatchlistItem[];
  /** Events that started in the last 24 hours, soonest first. */
  finished: WatchlistItem[];
  /** Ids of items whose event started more than 24 hours ago; see `deleteWatchlistItems`. */
  expiredIds: string[];
}

/** A user's watchlist, split by event start time. Reads only; the caller removes `expiredIds`. */
export async function getWatchlist(userId: string, now = new Date(), db: PrismaClient = prisma): Promise<WatchlistView> {
  const rows = await db.watchlistItem.findMany({ where: { userId }, orderBy: { startTime: "asc" } });
  const cutoff = new Date(now.getTime() - FINISHED_KEEP_MS);

  const view: WatchlistView = { items: [], finished: [], expiredIds: [] };
  for (const row of rows) {
    if (row.startTime > now) view.items.push(row);
    else if (row.startTime > cutoff) view.finished.push(row);
    else view.expiredIds.push(row.id);
  }
  return view;
}

/**
 * Deletes the given items of one user (the expired ones `getWatchlist` returned), but
 * only those still expired now: a selection re-added after `getWatchlist` read it keeps
 * its row id with a new startTime, and must not be deleted.
 */
export async function deleteWatchlistItems(
  userId: string,
  ids: string[],
  now = new Date(),
  db: PrismaClient = prisma,
): Promise<number> {
  if (ids.length === 0) return 0;
  const cutoff = new Date(now.getTime() - FINISHED_KEEP_MS);
  const { count } = await db.watchlistItem.deleteMany({
    where: { userId, id: { in: ids }, startTime: { lte: cutoff } },
  });
  return count;
}

export type AddToWatchlistResult =
  | { status: "saved"; item: WatchlistItem }
  | { status: "limit_reached" }
  // The event has started already: there is nothing left to watch.
  | { status: "already_started" }
  // No ACTIVE user with this id (removed or soft-deleted after the route's auth check).
  | { status: "not_found" };

/**
 * Adds a selection, or updates it if it's already on the user's watchlist.
 *
 * Differences from laneta-server:
 * - The limit counts events that haven't started, and only stops new selections: a
 *   user at 10 can still update one they already watch (the old route counted first
 *   and refused), and events that already started no longer use up places.
 * - An event that has started can't be added (the old route stored it). That keeps the
 *   limit airtight: only the passing of time moves an item to "finished".
 * - The user's row is locked for the whole transaction, so concurrent adds are
 *   serialized and can't take the list past the limit (the old count-then-write
 *   could).
 * - Updating also refreshes eventName and startTime, in case the event was
 *   renamed or rescheduled (the old route kept the first values).
 */
export async function addToWatchlist(
  userId: string,
  input: AddWatchlistInput,
  db: PrismaClient = prisma,
  now = new Date(),
): Promise<AddToWatchlistResult> {
  if (input.startTime <= now) return { status: "already_started" };

  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User" WHERE id = ${userId} AND status = 'ACTIVE' FOR UPDATE`;
    if (locked.length === 0) return { status: "not_found" } as const;

    const key = { userId, eventId: input.eventId, selectionName: input.selectionName };
    const existing = await tx.watchlistItem.findUnique({
      where: { userId_eventId_selectionName: key },
      select: { startTime: true },
    });
    // Already watched and still upcoming: an update, it takes no new place. Otherwise
    // (new, or a finished one being watched again) it joins the upcoming ones.
    if (!existing || existing.startTime <= now) {
      const upcoming = await tx.watchlistItem.count({ where: { userId, startTime: { gt: now } } });
      if (upcoming >= MAX_WATCHLIST_ITEMS) return { status: "limit_reached" } as const;
    }

    const changes = {
      eventName: input.eventName,
      initialOdds: input.currentOdds,
      targetOdds: input.targetOdds,
      startTime: input.startTime,
    };
    const item = await tx.watchlistItem.upsert({
      where: { userId_eventId_selectionName: key },
      update: changes,
      create: { ...key, ...changes, sportCode: input.sportCode },
    });
    return { status: "saved", item } as const;
  });
}

/** Sets or clears (null) the target odds of one watched selection. Returns how many rows changed (0 or 1). */
export async function updateTargetOdds(
  userId: string,
  eventId: string,
  selectionName: string,
  targetOdds: number | null,
  db: PrismaClient = prisma,
): Promise<number> {
  const { count } = await db.watchlistItem.updateMany({
    where: { userId, eventId, selectionName },
    data: { targetOdds },
  });
  return count;
}

export interface LatestPrice {
  /** Decimal odds in the newest snapshot, or null when there is none or the selection isn't in it. */
  currentOdds: number | null;
  /** When that snapshot was taken (null with no snapshot). */
  snapshotAt: Date | null;
}

const priceKey = (eventId: string, selectionName: string) => `${eventId}\u0000${selectionName}`;
/** The key `getLatestPrices` uses in its map. */
export const latestPriceKey = priceKey;

/**
 * The newest price of each watched selection, read from the odds-watchlist job's snapshots
 * (no feed call). The job snapshots each event's main market for its sport
 * (MARKET_TYPE_BY_SPORT), so selections of other markets get `currentOdds: null`.
 * A snapshot taken before the item was created is not used: comparing the starting odds
 * with a price read before them would show a move that didn't happen since following.
 * Returns a map keyed by `latestPriceKey(eventId, selectionName)`.
 */
export async function getLatestPrices(
  items: Pick<WatchlistItem, "eventId" | "sportCode" | "selectionName" | "createdAt">[],
  db: PrismaClient = prisma,
): Promise<Map<string, LatestPrice>> {
  const prices = new Map<string, LatestPrice>();
  if (items.length === 0) return prices;

  const marketTypeByEvent = new Map<string, string>();
  for (const item of items) {
    marketTypeByEvent.set(item.eventId, MARKET_TYPE_BY_SPORT[item.sportCode] ?? DEFAULT_MARKET_TYPE);
  }
  // Newest snapshot per event and market type; a user watches at most a handful of events.
  const snapshots = await db.oddsSnapshot.findMany({
    where: { OR: [...marketTypeByEvent].map(([eventId, marketType]) => ({ eventId, marketType })) },
    orderBy: { capturedAt: "desc" },
    distinct: ["eventId", "marketType"],
  });
  const newest = new Map(snapshots.map((s) => [s.eventId, s]));

  for (const item of items) {
    const latest = newest.get(item.eventId);
    const snapshot = latest && latest.capturedAt >= item.createdAt ? latest : undefined;
    const selections = Array.isArray(snapshot?.selections) ? (snapshot.selections as unknown as OddsSelection[]) : [];
    const price = Number.parseFloat(selections.find((s) => s?.name === item.selectionName)?.dec_prc ?? "");
    prices.set(priceKey(item.eventId, item.selectionName), {
      currentOdds: Number.isFinite(price) && price > 0 ? price : null,
      snapshotAt: snapshot?.capturedAt ?? null,
    });
  }
  return prices;
}

/** Stops watching a selection. Returns how many rows were deleted (0 or 1). */
export async function removeFromWatchlist(
  userId: string,
  eventId: string,
  selectionName: string,
  db: PrismaClient = prisma,
): Promise<number> {
  const { count } = await db.watchlistItem.deleteMany({ where: { userId, eventId, selectionName } });
  return count;
}

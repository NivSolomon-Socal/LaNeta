import { prisma, type PrismaClient, type WatchlistItem } from "@laneta/db";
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
  // No ACTIVE user with this id (removed or soft-deleted after the route's auth check).
  | { status: "not_found" };

/**
 * Adds a selection, or updates it if it's already on the user's watchlist.
 *
 * Differences from laneta-server:
 * - The limit only stops new selections: a user at 10 items can still update one
 *   they already watch (the old route counted first and refused).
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
): Promise<AddToWatchlistResult> {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User" WHERE id = ${userId} AND status = 'ACTIVE' FOR UPDATE`;
    if (locked.length === 0) return { status: "not_found" } as const;

    const key = { userId, eventId: input.eventId, selectionName: input.selectionName };
    const existing = await tx.watchlistItem.findUnique({
      where: { userId_eventId_selectionName: key },
      select: { id: true },
    });
    if (!existing) {
      const count = await tx.watchlistItem.count({ where: { userId } });
      if (count >= MAX_WATCHLIST_ITEMS) return { status: "limit_reached" } as const;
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

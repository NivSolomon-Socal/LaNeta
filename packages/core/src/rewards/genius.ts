import { prisma, type PrismaClient } from "@laneta/db";
import { awardPoints } from "./points";

// Genius (affiliate network) sends a postback when a tracked user signs up or
// makes a first deposit at Caliente. The user is matched by the click id
// stored on User.clickId during the affiliate redirect.

export type GeniusConversion = "caliente_signup" | "caliente_fd";

export const GENIUS_CONVERSION_LABELS: Record<GeniusConversion, string> = {
  caliente_signup: "Caliente signup",
  caliente_fd: "Caliente first deposit",
};

const DAY_MS = 86_400_000;
/** A queued postback is credited only within this many days of the (last) postback. */
export const PENDING_REPLAY_DAYS = 90;
/** Credited queue rows are kept this many days after crediting, then deleted. */
export const CREDITED_RETENTION_DAYS = 30;

const CLICK_ID_PARAMS = ["clickid", "clickId", "click_id", "cid", "subid"] as const;

/** The click id from the postback query: the first of clickid, clickId, click_id, cid, subid that is present (trimmed), as laneta-server. */
export function extractClickId(params: URLSearchParams): string | null {
  for (const name of CLICK_ID_PARAMS) {
    const value = params.get(name);
    if (value !== null) return value.trim() || null;
  }
  return null;
}

export type GeniusConversionResult =
  | { matched: false; queued: boolean }
  | { matched: true; userId: string; awarded: boolean };

/**
 * The user a click id belongs to: the oldest ACTIVE user with it (clickId isn't
 * unique). When that user is banned the click id has no owner: a newer user who
 * shares it is not credited for someone else's conversion.
 */
async function findClickOwner(clickId: string, db: PrismaClient): Promise<{ id: string } | null> {
  const oldest = await db.user.findFirst({
    where: { clickId, status: "ACTIVE" },
    select: { id: true, isBanned: true },
    orderBy: { createdAt: "asc" },
  });
  return oldest && !oldest.isBanned ? { id: oldest.id } : null;
}

/**
 * "awarded": points written. "already": this user already has the conversion's
 * dedup key (credited before, so the work is done). "skipped": nothing was written
 * and nothing is recorded (inactive or missing task, maximum reached, user no
 * longer ACTIVE): the conversion has to stay pending.
 */
type AwardOutcome = "awarded" | "already" | "skipped";

async function award(userId: string, clickId: string, conversion: GeniusConversion, db: PrismaClient): Promise<AwardOutcome> {
  const dedupKey = `${conversion}:${userId}`;
  const result = await awardPoints(
    {
      userId,
      taskType: conversion,
      dedupKey,
      metadata: { clickId, source: "genius_postback" },
      description: GENIUS_CONVERSION_LABELS[conversion],
    },
    db,
  );
  if (result !== null) return "awarded";
  return (await db.pointTransaction.findUnique({ where: { dedupKey }, select: { id: true } })) ? "already" : "skipped";
}

/**
 * Credits the conversion's task to the user this click id belongs to (see
 * findClickOwner), once per user (dedup key "<task>:<userId>"). awarded is false when it was credited
 * before or the task is inactive. Database errors are thrown.
 *
 * No such user yet (the postback can arrive before the user's tracking is saved):
 * the conversion is kept in GeniusPendingConversion (queued: true) and credited by
 * creditPendingGeniusConversions when a user gets the click id. The user is looked
 * up again after the row is written, so a user who saved the click id in between
 * isn't missed (the dedup key makes a double credit impossible).
 *
 * Changed: only ACTIVE users match (laneta-server could match a deleted user's row),
 * banned users don't, and an unmatched postback is kept instead of lost.
 */
export async function creditGeniusConversion(
  clickId: string,
  conversion: GeniusConversion,
  db: PrismaClient = prisma,
): Promise<GeniusConversionResult> {
  const user = await findClickOwner(clickId, db);
  if (user) return { matched: true, userId: user.id, awarded: (await award(user.id, clickId, conversion, db)) === "awarded" };

  await db.geniusPendingConversion.upsert({
    where: { clickId_conversion: { clickId, conversion } },
    create: { clickId, conversion },
    // A repeated postback starts the replay window again (credited rows are aged by creditedAt).
    update: { createdAt: new Date() },
  });
  const late = await findClickOwner(clickId, db);
  if (!late) return { matched: false, queued: true };

  const outcome = await award(late.id, clickId, conversion, db);
  if (outcome !== "skipped") await markCredited(clickId, conversion, late.id, db);
  return { matched: true, userId: late.id, awarded: outcome === "awarded" };
}

async function markCredited(clickId: string, conversion: GeniusConversion, userId: string, db: PrismaClient): Promise<void> {
  await db.geniusPendingConversion.updateMany({
    where: { clickId, conversion, creditedAt: null },
    data: { creditedAt: new Date(), userId },
  });
}

/**
 * Credits the postbacks that arrived before this user had a click id. Call it
 * after the user's tracking is saved; pass knownClickId when the caller already has
 * the user's click id, to skip reading it. Does nothing unless the user has a click id,
 * something is pending for it and the user is its owner (the one a postback would
 * match). A conversion that couldn't be written (task inactive) stays pending.
 * Postbacks older than PENDING_REPLAY_DAYS are not credited. Returns the conversions
 * credited now.
 */
export async function creditPendingGeniusConversions(
  userId: string,
  db: PrismaClient = prisma,
  knownClickId?: string | null,
): Promise<GeniusConversion[]> {
  // The caller may already have the user's click id (it never changes once set); otherwise read it.
  const clickId = knownClickId !== undefined ? knownClickId : (await db.user.findUnique({ where: { id: userId }, select: { clickId: true } }))?.clickId;
  if (!clickId) return [];

  // Nearly every call finds nothing pending: that is one query on an indexed column, and nothing more.
  const since = new Date(Date.now() - PENDING_REPLAY_DAYS * DAY_MS);
  const pending = await db.geniusPendingConversion.findMany({ where: { clickId, creditedAt: null, createdAt: { gte: since } } });
  if (pending.length === 0) return [];
  if ((await findClickOwner(clickId, db))?.id !== userId) return [];

  const credited: GeniusConversion[] = [];
  for (const row of pending) {
    const conversion = row.conversion as GeniusConversion;
    const outcome = await award(userId, clickId, conversion, db);
    if (outcome === "awarded") credited.push(conversion);
    // Left pending when nothing was written (e.g. the task is switched off), so it can still be credited later.
    if (outcome !== "skipped") await markCredited(clickId, conversion, userId, db);
  }
  return credited;
}

/**
 * Deletes the queue rows that are no longer needed: credited ones CREDITED_RETENTION_DAYS
 * after they were credited, and uncredited ones PENDING_REPLAY_DAYS after the postback
 * (they can no longer be credited). Returns how many of each were deleted. Meant to
 * run on a schedule (apps/worker); safe to run any time and in parallel.
 */
export async function deleteExpiredGeniusPendingConversions(
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<{ credited: number; expired: number }> {
  const credited = await db.geniusPendingConversion.deleteMany({
    where: { creditedAt: { lt: new Date(now.getTime() - CREDITED_RETENTION_DAYS * DAY_MS) } },
  });
  const expired = await db.geniusPendingConversion.deleteMany({
    where: { creditedAt: null, createdAt: { lt: new Date(now.getTime() - PENDING_REPLAY_DAYS * DAY_MS) } },
  });
  return { credited: credited.count, expired: expired.count };
}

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

/** The user a click id belongs to: the oldest ACTIVE, not banned user with it (clickId isn't unique). */
async function findClickOwner(clickId: string, db: PrismaClient): Promise<{ id: string } | null> {
  return db.user.findFirst({
    where: { clickId, status: "ACTIVE", isBanned: false },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
}

async function award(userId: string, clickId: string, conversion: GeniusConversion, db: PrismaClient): Promise<boolean> {
  const result = await awardPoints(
    {
      userId,
      taskType: conversion,
      dedupKey: `${conversion}:${userId}`,
      metadata: { clickId, source: "genius_postback" },
      description: GENIUS_CONVERSION_LABELS[conversion],
    },
    db,
  );
  return result !== null;
}

/**
 * Credits the conversion's task to the ACTIVE, not banned user with this click id,
 * once per user (dedup key "<task>:<userId>"). awarded is false when it was credited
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
  if (user) return { matched: true, userId: user.id, awarded: await award(user.id, clickId, conversion, db) };

  await db.geniusPendingConversion.upsert({
    where: { clickId_conversion: { clickId, conversion } },
    create: { clickId, conversion },
    update: {},
  });
  const late = await findClickOwner(clickId, db);
  if (!late) return { matched: false, queued: true };

  const awarded = await award(late.id, clickId, conversion, db);
  await markCredited(clickId, conversion, late.id, db);
  return { matched: true, userId: late.id, awarded };
}

async function markCredited(clickId: string, conversion: GeniusConversion, userId: string, db: PrismaClient): Promise<void> {
  await db.geniusPendingConversion.updateMany({
    where: { clickId, conversion, creditedAt: null },
    data: { creditedAt: new Date(), userId },
  });
}

/**
 * Credits the postbacks that arrived before this user had a click id. Call it
 * after the user's tracking is saved. Does nothing unless the user is ACTIVE, not
 * banned, has a click id and is the oldest user with it (the one a postback would
 * match). Returns the conversions credited now.
 */
export async function creditPendingGeniusConversions(userId: string, db: PrismaClient = prisma): Promise<GeniusConversion[]> {
  const clickId = (await db.user.findUnique({ where: { id: userId }, select: { clickId: true } }))?.clickId;
  if (!clickId) return [];
  if ((await findClickOwner(clickId, db))?.id !== userId) return [];

  const pending = await db.geniusPendingConversion.findMany({ where: { clickId, creditedAt: null } });
  const credited: GeniusConversion[] = [];
  for (const row of pending) {
    const conversion = row.conversion as GeniusConversion;
    if (await award(userId, clickId, conversion, db)) credited.push(conversion);
    await markCredited(clickId, conversion, userId, db);
  }
  return credited;
}

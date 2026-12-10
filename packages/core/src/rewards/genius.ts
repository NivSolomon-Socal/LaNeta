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

export type GeniusConversionResult = { matched: false } | { matched: true; userId: string; awarded: boolean };

/**
 * Credits the conversion's task to the ACTIVE user with this click id, once per
 * user (dedup key "<task>:<userId>"). awarded is false when it was credited
 * before or the task is inactive. Database errors are thrown.
 *
 * Changed: only ACTIVE users match (laneta-server could match a deleted user's row).
 */
export async function creditGeniusConversion(
  clickId: string,
  conversion: GeniusConversion,
  db: PrismaClient = prisma,
): Promise<GeniusConversionResult> {
  const user = await db.user.findFirst({ where: { clickId, status: "ACTIVE" }, select: { id: true }, orderBy: { createdAt: "asc" } });
  if (!user) return { matched: false };

  const result = await awardPoints(
    {
      userId: user.id,
      taskType: conversion,
      dedupKey: `${conversion}:${user.id}`,
      metadata: { clickId, source: "genius_postback" },
      description: GENIUS_CONVERSION_LABELS[conversion],
    },
    db,
  );
  return { matched: true, userId: user.id, awarded: result !== null };
}

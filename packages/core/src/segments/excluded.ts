import { prisma, type PrismaClient } from "@laneta/db";
import { getSegmentUserIds } from "../admin/engagement";

// The cached half of laneta-server services/email/engagementSegment.js
// (getExcludedUserIds): the users a burst send leaves out. The classifier itself is
// admin/engagement.

export const EXCLUDED_CACHE_KEY = "engagement:excluded";
/** Five minutes, like laneta-server: a burst reuses one classification of every user. */
export const EXCLUDED_CACHE_TTL_SECONDS = 300;

/** The part of @laneta/redis's Cache used here (RedisCache and MemoryCache fit; they never throw). */
export interface ExcludedCache {
  getOrSet<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T>;
}

export interface ExcludedUserIds {
  dead: string[];
  cooling: string[];
}

/**
 * Ids of the dead and cooling users, for burst sends to skip. Without a `cache`, or when
 * the cache is down (a Cache never throws), it classifies every user on each call.
 * Deleted users are never in a segment.
 */
export async function getExcludedUserIds(
  deps: { db?: PrismaClient; cache?: ExcludedCache } = {},
): Promise<ExcludedUserIds> {
  const load = async (): Promise<ExcludedUserIds> => {
    const { dead, cooling } = await getSegmentUserIds(deps.db ?? prisma);
    return { dead, cooling };
  };
  return deps.cache ? deps.cache.getOrSet(EXCLUDED_CACHE_KEY, EXCLUDED_CACHE_TTL_SECONDS, load) : load();
}

/** Drops the dead users from `userIds`, and the cooling ones too with `skipCooling`. */
export function withoutExcluded(
  userIds: string[],
  excluded: ExcludedUserIds,
  options: { skipCooling?: boolean } = {},
): string[] {
  const skip = new Set(excluded.dead);
  if (options.skipCooling) for (const id of excluded.cooling) skip.add(id);
  return userIds.filter((id) => !skip.has(id));
}

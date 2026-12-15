import { prisma, type PrismaClient } from "@laneta/db";
import { invalidateBannedWordsCache } from "../comments/word-filter";

// laneta-server's services/comments/wordFilter.js cache: the active banned
// words, lower-cased, kept in memory for 5 minutes. The player comment filter
// (`@laneta/core/comments` `checkContent`) keeps its own compiled matcher, so
// invalidating here also clears that one: an admin change is seen at once by the
// process that handled it, as when laneta-server had a single cache.
// Per process: other API instances see a change after the TTL, as before.
const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedWords: string[] | null = null;
let cacheExpiry = 0;

export async function loadBannedWords(db: PrismaClient = prisma): Promise<string[]> {
  const now = Date.now();
  if (cachedWords && now < cacheExpiry) return cachedWords;
  const words = await db.bannedWord.findMany({ where: { isActive: true }, select: { word: true } });
  cachedWords = words.map((w) => w.word.toLowerCase());
  cacheExpiry = now + CACHE_TTL_MS;
  return cachedWords;
}

/** Drops both caches (this one and the comment filter's); the next read loads the table again. Call after the change has committed. */
export function invalidateBannedWordCache(): void {
  cachedWords = null;
  cacheExpiry = 0;
  invalidateBannedWordsCache();
}

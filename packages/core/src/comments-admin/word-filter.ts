import { prisma, type PrismaClient } from "@laneta/db";

// laneta-server's services/comments/wordFilter.js cache: the active banned
// words, lower-cased, kept in memory for 5 minutes. Only the part the admin
// routes need is here (load + invalidate); the player comments branch adds
// `checkContent` on top of `loadBannedWords` and shares this cache, so an
// admin change is seen at once by the process that handled it.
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

/** Drops the cache; the next `loadBannedWords` reads the table again. Call after the change has committed. */
export function invalidateBannedWordCache(): void {
  cachedWords = null;
  cacheExpiry = 0;
}

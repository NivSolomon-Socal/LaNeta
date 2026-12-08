import { prisma, type PrismaClient } from "@laneta/db";

/** Banned words are read from the database at most this often per process. */
export const BANNED_WORDS_CACHE_MS = 5 * 60 * 1000;

let cached: { words: string[]; expiresAt: number } | null = null;

async function loadBannedWords(db: PrismaClient): Promise<string[]> {
  const now = Date.now();
  if (cached && now < cached.expiresAt) return cached.words;
  const rows = await db.bannedWord.findMany({ where: { isActive: true }, select: { word: true } });
  cached = { words: rows.map((row) => row.word.toLowerCase()), expiresAt: now + BANNED_WORDS_CACHE_MS };
  return cached.words;
}

/** Forget the cached list (after an admin changes banned words, and in tests). */
export function invalidateBannedWordsCache(): void {
  cached = null;
}

/** Lower case, with common look-alike characters replaced: @→a, 0→o, 1→i, 3→e, $ and 5→s. */
export function normalizeForFilter(content: string): string {
  return content
    .toLowerCase()
    .replace(/@/g, "a")
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/[$5]/g, "s");
}

export type FilterResult = { passed: true } | { passed: false; matchedWord: string };

/**
 * Same check as laneta-server's wordFilter: fails when any active banned word
 * appears anywhere in the normalised text (substring match, so it also matches
 * inside longer words).
 */
export async function checkContent(content: string, db: PrismaClient = prisma): Promise<FilterResult> {
  const normalized = normalizeForFilter(content);
  for (const word of await loadBannedWords(db)) {
    if (normalized.includes(word)) return { passed: false, matchedWord: word };
  }
  return { passed: true };
}

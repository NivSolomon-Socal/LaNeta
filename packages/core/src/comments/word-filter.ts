import { prisma, type PrismaClient } from "@laneta/db";

/** Banned words are read from the database at most this often per process. */
export const BANNED_WORDS_CACHE_MS = 5 * 60 * 1000;

/**
 * How a banned-word entry matches (BannedWord.word):
 * - a word or phrase matches whole words only: "culo" blocks "culo" but not
 *   "cálculo"; "hijo de puta" matches the phrase.
 * - a trailing `*` also matches longer words that start with it: "pendej*"
 *   blocks "pendejo", "pendejas", "pendejada".
 * - an entry that starts or ends with a non-letter ("t.me/", "100%") has no
 *   word boundary on that side, so "t.me/" matches "t.me/canal".
 * Entries and comments are normalised the same way (normalizeForFilter).
 */
interface Matcher {
  /** One regex for all entries: a quick yes/no. */
  any: RegExp | null;
  entries: { word: string; pattern: RegExp }[];
}

let cached: { matcher: Matcher; expiresAt: number } | null = null;

// Look-alike characters people use to get around filters. "!" isn't mapped:
// it ends sentences ("¡puta madre!" must still match "puta madre").
const LOOK_ALIKES: Record<string, string> = { "@": "a", "4": "a", "0": "o", "1": "i", "3": "e", $: "s", "5": "s", "7": "t" };
const LOOK_ALIKE_RE = /[@40135$7]/g;
const ZERO_WIDTH_RE = /[​-‍⁠﻿­]/g;
const N_TILDE = "";

/**
 * Lower case, full-width and styled letters folded (NFKC), accents removed
 * except ñ (so "coño" stays apart from "cono"), invisible characters dropped,
 * curly apostrophes made straight, look-alikes replaced (@ and 4→a, 0→o, 1→i, 3→e, $ and 5→s, 7→t), and runs
 * of whitespace turned into one space.
 */
export function normalizeForFilter(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .normalize("NFKC")
    .toLowerCase()
    .replace(ZERO_WIDTH_RE, "")
    .replace(/ñ/g, N_TILDE)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll(N_TILDE, "ñ")
    .replace(LOOK_ALIKE_RE, (char) => LOOK_ALIKES[char] ?? char)
    .replace(/\s+/g, " ")
    .trim();
}

/** "p.u.t.a", "h d p", "f-u-c-k" → "puta", "hdp", "fuck" (3 or more single letters split by separators). */
function joinSpacedLetters(text: string): string {
  return text.replace(/(?<!\p{L})\p{L}(?:[\s._\-*·,|/]+\p{L}(?!\p{L})){2,}/gu, (run) => run.replace(/[^\p{L}]/gu, ""));
}

/**
 * The forms of a normalised comment that are checked: as written, with runs of
 * 3+ repeated letters cut to one and to two ("puuuuta" → "puta", "perrrra" →
 * "perra"), and each of those with spaced-out letters joined.
 */
function variants(normalized: string): string[] {
  const forms = [normalized, normalized.replace(/(\p{L})\1{2,}/gu, "$1"), normalized.replace(/(\p{L})\1{2,}/gu, "$1$1")];
  return [...new Set(forms.flatMap((form) => [form, joinSpacedLetters(form)]))];
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Regex source for one entry, or null for an entry with nothing to match. */
function entrySource(raw: string): string | null {
  const word = normalizeForFilter(raw);
  const prefix = word.endsWith("*");
  const body = prefix ? word.replace(/\*+$/, "").trim() : word;
  if (!body) return null;
  const startsWithLetter = /^\p{L}/u.test(body);
  const endsWithLetter = /\p{L}$/u.test(body);
  return [
    startsWithLetter ? "(?<!\\p{L})" : "",
    escapeRegex(body),
    prefix ? "\\p{L}*" : endsWithLetter ? "(?!\\p{L})" : "",
  ].join("");
}

/** Compiles the active entries. Exported for tests. */
export function buildMatcher(words: readonly string[]): Matcher {
  const entries: Matcher["entries"] = [];
  for (const word of new Set(words)) {
    const source = entrySource(word);
    if (source) entries.push({ word, pattern: new RegExp(source, "u") });
  }
  const any = entries.length ? new RegExp(entries.map((entry) => entry.pattern.source).join("|"), "u") : null;
  return { any, entries };
}

/** The first entry found in the text, or null. Exported for tests. */
export function findBannedWord(content: string, matcher: Matcher): string | null {
  if (!matcher.any) return null;
  const forms = variants(normalizeForFilter(content)).filter((form) => matcher.any?.test(form));
  if (forms.length === 0) return null;
  for (const { word, pattern } of matcher.entries) {
    if (forms.some((form) => pattern.test(form))) return word;
  }
  return null;
}

async function loadMatcher(db: PrismaClient): Promise<Matcher> {
  const now = Date.now();
  if (cached && now < cached.expiresAt) return cached.matcher;
  const rows = await db.bannedWord.findMany({ where: { isActive: true }, select: { word: true } });
  cached = { matcher: buildMatcher(rows.map((row) => row.word)), expiresAt: now + BANNED_WORDS_CACHE_MS };
  return cached.matcher;
}

/** Forget the cached list (after an admin changes banned words, and in tests). */
export function invalidateBannedWordsCache(): void {
  cached = null;
}

export type FilterResult = { passed: true } | { passed: false; matchedWord: string };

/** Fails when the comment contains an active banned word or phrase (see Matcher for the rules). */
export async function checkContent(content: string, db: PrismaClient = prisma): Promise<FilterResult> {
  const matchedWord = findBannedWord(content, await loadMatcher(db));
  return matchedWord === null ? { passed: true } : { passed: false, matchedWord };
}

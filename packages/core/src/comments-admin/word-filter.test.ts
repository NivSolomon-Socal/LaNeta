import type { PrismaClient } from "@laneta/db";
import { afterEach, describe, expect, it } from "vitest";
import { checkContent } from "../comments/word-filter";
import { invalidateBannedWordCache, loadBannedWords } from "./word-filter";

// Only bannedWord.findMany, which both caches read.
let words: string[] = [];
const db = { bannedWord: { findMany: async () => words.map((word) => ({ word })) } } as unknown as PrismaClient;

afterEach(() => {
  words = [];
  invalidateBannedWordCache();
});

describe("invalidateBannedWordCache", () => {
  it("also clears the player comment filter's cache, so an admin change applies at once", async () => {
    invalidateBannedWordCache();
    expect((await checkContent("hola zzword amigo", db)).passed).toBe(true); // the comment filter caches an empty list

    words = ["zzword"];
    expect((await checkContent("hola zzword amigo", db)).passed).toBe(true); // still cached: why the admin routes must invalidate

    invalidateBannedWordCache(); // what the add/remove admin routes call after their transaction commits
    expect(await checkContent("hola zzword amigo", db)).toEqual({ passed: false, matchedWord: "zzword" });
    expect(await loadBannedWords(db)).toEqual(["zzword"]);

    words = [];
    invalidateBannedWordCache();
    expect((await checkContent("hola zzword amigo", db)).passed).toBe(true);
    expect(await loadBannedWords(db)).toEqual([]);
  });
});

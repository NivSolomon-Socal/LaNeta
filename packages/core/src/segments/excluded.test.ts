import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { EXCLUDED_CACHE_KEY, getExcludedUserIds, withoutExcluded, type ExcludedCache } from "./excluded";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

async function makeUser(mail?: { openedAt?: Date; deliveredAt?: Date }, deleted = false) {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const user = await db.user.create({
    data: { clerkId, email: `exc-${clerkId}@example.com`, status: deleted ? "DELETED" : "ACTIVE", preferences: { create: {} } },
  });
  if (mail) await db.emailLog.create({ data: { userId: user.id, subject: "s", recipient: user.email, status: "delivered", ...mail } });
  return user;
}

/** A Cache that remembers what was stored, to see hits and misses. */
function fakeCache(initial?: unknown) {
  let stored = initial;
  const calls = { loads: 0, ttl: 0 };
  const cache: ExcludedCache = {
    async getOrSet<T>(key: string, ttlSeconds: number, load: () => Promise<T>) {
      expect(key).toBe(EXCLUDED_CACHE_KEY);
      calls.ttl = ttlSeconds;
      if (stored !== undefined) return stored as T;
      calls.loads++;
      stored = await load();
      return stored as T;
    },
  };
  return { cache, calls };
}

afterEach(async () => {
  const users = await db.user.findMany({ where: { clerkId: { in: clerkIds.splice(0) } }, select: { id: true } });
  await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
});
afterAll(() => db.$disconnect());

describe("getExcludedUserIds", () => {
  it("lists dead and cooling users, not active or deleted ones", async () => {
    const active = await makeUser();
    const cooling = await makeUser({ deliveredAt: ago(1) });
    const dead = await makeUser({ deliveredAt: ago(5) });
    const deletedDead = await makeUser({ deliveredAt: ago(5) }, true);

    const excluded = await getExcludedUserIds({ db });

    expect(excluded.dead).toContain(dead.id);
    expect(excluded.cooling).toContain(cooling.id);
    for (const list of [excluded.dead, excluded.cooling]) {
      expect(list).not.toContain(active.id);
      expect(list).not.toContain(deletedDead.id);
    }
  });

  it("loads once and then serves the cached value for five minutes", async () => {
    const dead = await makeUser({ deliveredAt: ago(5) });
    const { cache, calls } = fakeCache();

    const first = await getExcludedUserIds({ db, cache });
    await makeUser({ deliveredAt: ago(6) }); // not seen: the cache answers
    const second = await getExcludedUserIds({ db, cache });

    expect(first.dead).toContain(dead.id);
    expect(second).toEqual(first);
    expect(calls).toEqual({ loads: 1, ttl: 300 });
  });

  it("returns a cached value without touching the database", async () => {
    const cached = { dead: ["a"], cooling: ["b"] };
    expect(await getExcludedUserIds({ cache: fakeCache(cached).cache })).toEqual(cached);
  });
});

describe("withoutExcluded", () => {
  const excluded = { dead: ["d1", "d2"], cooling: ["c1"] };
  it("drops dead users and keeps cooling ones by default", () => {
    expect(withoutExcluded(["a", "d1", "c1", "b"], excluded)).toEqual(["a", "c1", "b"]);
  });
  it("also drops cooling users with skipCooling", () => {
    expect(withoutExcluded(["a", "d1", "c1", "b"], excluded, { skipCooling: true })).toEqual(["a", "b"]);
  });
});

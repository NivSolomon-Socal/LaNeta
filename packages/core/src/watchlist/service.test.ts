import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  MAX_WATCHLIST_ITEMS,
  addToWatchlist,
  deleteWatchlistItems,
  getLatestPrices,
  getWatchlist,
  latestPriceKey,
  removeFromWatchlist,
  updateTargetOdds,
} from "./service";
import type { AddWatchlistInput } from "./validation";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  return db.user.create({ data: { clerkId, email: `${clerkId}@example.com` } });
}

const HOUR = 60 * 60 * 1000;
const now = new Date("2026-12-10T12:00:00.000Z");

const selection = (n: number, startTime = new Date(now.getTime() + HOUR)): AddWatchlistInput => ({
  eventId: `evt-${n}`,
  eventName: `Event ${n}`,
  sportCode: "FOOT",
  selectionName: "Home",
  currentOdds: 2,
  targetOdds: null,
  startTime,
});

/** A row as it is after its event started (adding one is refused now, so seed it directly). */
const seedStarted = (userId: string, n: number, startTime: Date) =>
  db.watchlistItem.create({
    data: { userId, eventId: `evt-${n}`, eventName: `Event ${n}`, sportCode: "FOOT", selectionName: "Home", initialOdds: 2, startTime },
  });

async function fill(userId: string, count: number) {
  for (let i = 0; i < count; i++) {
    const result = await addToWatchlist(userId, selection(i), db, now);
    expect(result.status).toBe("saved");
  }
}

const snapshotEventIds: string[] = [];

afterEach(async () => {
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
  await db.oddsSnapshot.deleteMany({ where: { eventId: { in: snapshotEventIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe("addToWatchlist", () => {
  it("creates an item", async () => {
    const user = await newUser();
    const result = await addToWatchlist(user.id, { ...selection(1), targetOdds: 3 }, db, now);
    expect(result).toMatchObject({
      status: "saved",
      item: { userId: user.id, eventId: "evt-1", selectionName: "Home", initialOdds: 2, targetOdds: 3 },
    });
  });

  it("adding the same selection again updates it, including eventName and startTime", async () => {
    const user = await newUser();
    await addToWatchlist(user.id, { ...selection(1), targetOdds: 3 }, db, now);
    const rescheduled = new Date(now.getTime() + 5 * HOUR);
    const result = await addToWatchlist(
      user.id,
      { ...selection(1), eventName: "Renamed", currentOdds: 2.4, targetOdds: null, startTime: rescheduled, sportCode: "BASK" },
      db,
      now,
    );

    expect(result).toMatchObject({
      status: "saved",
      item: { eventName: "Renamed", initialOdds: 2.4, targetOdds: null, startTime: rescheduled, sportCode: "FOOT" },
    });
    expect(await db.watchlistItem.count({ where: { userId: user.id } })).toBe(1);
  });

  it(`refuses a new selection beyond ${MAX_WATCHLIST_ITEMS} items`, async () => {
    const user = await newUser();
    await fill(user.id, MAX_WATCHLIST_ITEMS);
    expect(await addToWatchlist(user.id, selection(99), db, now)).toEqual({ status: "limit_reached" });
  });

  it("at the limit, still updates a selection already watched (laneta-server refused)", async () => {
    const user = await newUser();
    await fill(user.id, MAX_WATCHLIST_ITEMS);
    const result = await addToWatchlist(user.id, { ...selection(0), targetOdds: 4 }, db, now);
    expect(result).toMatchObject({ status: "saved", item: { eventId: "evt-0", targetOdds: 4 } });
  });

  it("concurrent adds can't take the list past the limit", async () => {
    const user = await newUser();
    await fill(user.id, MAX_WATCHLIST_ITEMS - 1);
    const results = await Promise.all([100, 101, 102, 103].map((n) => addToWatchlist(user.id, selection(n), db, now)));

    expect(results.filter((r) => r.status === "saved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "limit_reached")).toHaveLength(3);
    expect(await db.watchlistItem.count({ where: { userId: user.id } })).toBe(MAX_WATCHLIST_ITEMS);
  });

  it("concurrent adds of the same selection leave one row", async () => {
    const user = await newUser();
    const results = await Promise.all([1, 2, 3].map(() => addToWatchlist(user.id, selection(7), db, now)));
    expect(results.every((r) => r.status === "saved")).toBe(true);
    expect(await db.watchlistItem.count({ where: { userId: user.id } })).toBe(1);
  });

  it("not_found for a soft-deleted or unknown user", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { status: "DELETED" } });
    expect(await addToWatchlist(user.id, selection(1), db, now)).toEqual({ status: "not_found" });
    expect(await addToWatchlist(randomUUID(), selection(1), db, now)).toEqual({ status: "not_found" });
  });

  it("refuses an event that has started, or starts right now", async () => {
    const user = await newUser();
    expect(await addToWatchlist(user.id, selection(1, new Date(now.getTime() - HOUR)), db, now)).toEqual({ status: "already_started" });
    expect(await addToWatchlist(user.id, selection(2, now), db, now)).toEqual({ status: "already_started" });
    expect(await db.watchlistItem.count({ where: { userId: user.id } })).toBe(0);
  });

  it("finished events don't use up places: 10 upcoming are allowed next to finished ones", async () => {
    const user = await newUser();
    for (let i = 0; i < 4; i++) await seedStarted(user.id, 200 + i, new Date(now.getTime() - (i + 1) * HOUR));
    await fill(user.id, MAX_WATCHLIST_ITEMS);
    expect(await db.watchlistItem.count({ where: { userId: user.id } })).toBe(MAX_WATCHLIST_ITEMS + 4);
    expect(await addToWatchlist(user.id, selection(99), db, now)).toEqual({ status: "limit_reached" });
  });

  it("watching a finished selection again takes a place, so it is refused at the limit", async () => {
    const user = await newUser();
    await seedStarted(user.id, 300, new Date(now.getTime() - HOUR));
    await fill(user.id, MAX_WATCHLIST_ITEMS);
    expect(await addToWatchlist(user.id, selection(300), db, now)).toEqual({ status: "limit_reached" });
    // With room, the same call brings it back as an upcoming item.
    await db.watchlistItem.delete({ where: { userId_eventId_selectionName: { userId: user.id, eventId: "evt-0", selectionName: "Home" } } });
    expect((await addToWatchlist(user.id, selection(300), db, now)).status).toBe("saved");
  });

  it("the limit is per user", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await fill(a.id, MAX_WATCHLIST_ITEMS);
    expect((await addToWatchlist(b.id, selection(1), db, now)).status).toBe("saved");
  });
});

describe("getWatchlist", () => {
  it("splits items into upcoming, finished in the last 24h and expired", async () => {
    const user = await newUser();
    const at = (offset: number) => new Date(now.getTime() + offset);
    await addToWatchlist(user.id, selection(1, at(3 * HOUR)), db, now);
    await addToWatchlist(user.id, selection(2, at(HOUR)), db, now);
    await seedStarted(user.id, 3, at(-2 * HOUR));
    await seedStarted(user.id, 4, at(-25 * HOUR));
    await seedStarted(user.id, 5, now); // starting now counts as started

    const view = await getWatchlist(user.id, now, db);
    expect(view.items.map((i) => i.eventId)).toEqual(["evt-2", "evt-1"]);
    expect(view.finished.map((i) => i.eventId)).toEqual(["evt-3", "evt-5"]);
    expect(view.expiredIds).toHaveLength(1);

    expect(await deleteWatchlistItems(user.id, view.expiredIds, now, db)).toBe(1);
    expect((await getWatchlist(user.id, now, db)).expiredIds).toEqual([]);
  });

  it("returns only the user's own items, and deletes only their own", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await seedStarted(a.id, 1, new Date(now.getTime() - 48 * HOUR));
    const theirs = await getWatchlist(a.id, now, db);

    expect((await getWatchlist(b.id, now, db)).expiredIds).toEqual([]);
    expect(await deleteWatchlistItems(b.id, theirs.expiredIds, now, db)).toBe(0);
    expect(await deleteWatchlistItems(b.id, [], now, db)).toBe(0);
  });

  it("doesn't delete an expired item that was re-added before the cleanup ran", async () => {
    const user = await newUser();
    await seedStarted(user.id, 1, new Date(now.getTime() - 48 * HOUR));
    const view = await getWatchlist(user.id, now, db);
    expect(view.expiredIds).toHaveLength(1);

    // The user watches the same selection again: same row, new startTime.
    const readded = await addToWatchlist(user.id, selection(1, new Date(now.getTime() + HOUR)), db, now);
    expect(readded.status === "saved" && readded.item.id).toBe(view.expiredIds[0]);

    expect(await deleteWatchlistItems(user.id, view.expiredIds, now, db)).toBe(0);
    expect((await getWatchlist(user.id, now, db)).items.map((i) => i.eventId)).toEqual(["evt-1"]);
  });
});

describe("updateTargetOdds and removeFromWatchlist", () => {
  it("update sets and clears target odds; 0 when the selection isn't watched", async () => {
    const user = await newUser();
    await addToWatchlist(user.id, selection(1), db, now);

    expect(await updateTargetOdds(user.id, "evt-1", "Home", 3.5, db)).toBe(1);
    expect((await db.watchlistItem.findFirstOrThrow({ where: { userId: user.id } })).targetOdds).toBe(3.5);
    expect(await updateTargetOdds(user.id, "evt-1", "Home", null, db)).toBe(1);
    expect((await db.watchlistItem.findFirstOrThrow({ where: { userId: user.id } })).targetOdds).toBeNull();
    expect(await updateTargetOdds(user.id, "evt-1", "Away", 3, db)).toBe(0);
  });

  it("remove deletes one selection; other users' items are untouched", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await addToWatchlist(a.id, selection(1), db, now);
    await addToWatchlist(b.id, selection(1), db, now);

    expect(await removeFromWatchlist(b.id, "evt-1", "Home", db)).toBe(1);
    expect(await removeFromWatchlist(b.id, "evt-1", "Home", db)).toBe(0);
    expect(await db.watchlistItem.count({ where: { userId: a.id } })).toBe(1);
  });
});

describe("getLatestPrices", () => {
  const snapshot = (eventId: string, marketType: string, capturedAt: Date, selections: { name: string; dec_prc: string }[]) => {
    snapshotEventIds.push(eventId);
    return db.oddsSnapshot.create({ data: { eventId, marketType, capturedAt, selections } });
  };
  // Followed a day before `now`, so the snapshots below count unless a test says otherwise.
  const watched = (eventId: string, selectionName: string, sportCode = "FOOT", createdAt = new Date(now.getTime() - 24 * HOUR)) => ({
    eventId,
    selectionName,
    sportCode,
    createdAt,
  });

  it("reads each selection's price from the newest snapshot of the sport's main market", async () => {
    const eventId = `evt-${randomUUID()}`;
    const older = new Date(now.getTime() - HOUR);
    await snapshot(eventId, "MRES", older, [{ name: "Home", dec_prc: "1.80" }]);
    await snapshot(eventId, "MRES", now, [{ name: "Home", dec_prc: "2.10" }, { name: "Draw", dec_prc: "3.40" }]);
    // Another market type of the same event is not the one alerts watch.
    await snapshot(eventId, "OU", new Date(now.getTime() + HOUR), [{ name: "Home", dec_prc: "9.00" }]);

    const prices = await getLatestPrices([watched(eventId, "Home"), watched(eventId, "Draw")], db);
    expect(prices.get(latestPriceKey(eventId, "Home"))).toEqual({ currentOdds: 2.1, snapshotAt: now });
    expect(prices.get(latestPriceKey(eventId, "Draw"))).toEqual({ currentOdds: 3.4, snapshotAt: now });
  });

  it("uses the sport's market type (H2HT for basketball)", async () => {
    const eventId = `evt-${randomUUID()}`;
    await snapshot(eventId, "H2HT", now, [{ name: "Lakers", dec_prc: "1.50" }]);
    const prices = await getLatestPrices([watched(eventId, "Lakers", "BASK")], db);
    expect(prices.get(latestPriceKey(eventId, "Lakers"))?.currentOdds).toBe(1.5);
  });

  it("null price when there is no snapshot, the selection is missing or its price is unreadable", async () => {
    const [none, some] = [`evt-${randomUUID()}`, `evt-${randomUUID()}`];
    await snapshot(some, "MRES", now, [{ name: "Home", dec_prc: "0" }]);

    const prices = await getLatestPrices([watched(none, "Home"), watched(some, "Home"), watched(some, "Over 2.5")], db);
    expect(prices.get(latestPriceKey(none, "Home"))).toEqual({ currentOdds: null, snapshotAt: null });
    expect(prices.get(latestPriceKey(some, "Home"))).toEqual({ currentOdds: null, snapshotAt: now });
    expect(prices.get(latestPriceKey(some, "Over 2.5"))).toEqual({ currentOdds: null, snapshotAt: now });
  });

  it("a snapshot older than the item doesn't count: no move is shown from before following", async () => {
    const eventId = `evt-${randomUUID()}`;
    await snapshot(eventId, "MRES", new Date(now.getTime() - 20 * 60_000), [{ name: "Home", dec_prc: "2.00" }]);
    const followedAfter = watched(eventId, "Home", "FOOT", new Date(now.getTime() - 5 * 60_000));
    expect((await getLatestPrices([followedAfter], db)).get(latestPriceKey(eventId, "Home"))).toEqual({
      currentOdds: null,
      snapshotAt: null,
    });
    const followedBefore = watched(eventId, "Home", "FOOT", new Date(now.getTime() - 30 * 60_000));
    expect((await getLatestPrices([followedBefore], db)).get(latestPriceKey(eventId, "Home"))?.currentOdds).toBe(2);
  });

  it("an empty list makes no query", async () => {
    expect((await getLatestPrices([], db)).size).toBe(0);
  });
});

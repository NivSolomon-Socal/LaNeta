import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserFromClerk } from "../users";
import { createOddsEmailGate, memoryGateStore, type OddsEmailGate } from "./email-gate";
import { OddsEventNotFoundError } from "./errors";
import { runOddsWatchlist, type OddsUser } from "./run";
import type { OddsMovement } from "./movement";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];
const eventIds: string[] = [];

const oddsBody = (prices: Record<string, string>) => ({
  success: true,
  data: { Sport: { SBClass: [{ SBType: [{ Ev: [{ Mkt: [{ Seln: Object.entries(prices).map(([name, dec_prc]) => ({ name, Price: { dec_prc } })) }] }] }] }] } },
});

const newEvent = () => {
  const id = `evt_${randomUUID()}`;
  eventIds.push(id);
  return id;
};

async function newUser(over: { oddsAlerts?: boolean; deleted?: boolean } = {}) {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "", signupMethod: "email" }, db);
  if (over.oddsAlerts === false) await db.userPreferences.update({ where: { userId: user.id }, data: { oddsAlerts: false } });
  if (over.deleted) await db.user.update({ where: { id: user.id }, data: { status: "DELETED", deletedAt: new Date() } });
  return { ...user, clerkId };
}

const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000);

async function watch(userId: string, eventId: string, selectionName: string, over: { sportCode?: string; targetOdds?: number | null; startTime?: Date; eventName?: string } = {}) {
  return db.watchlistItem.create({
    data: {
      userId,
      eventId,
      eventName: over.eventName ?? "América v Chivas",
      sportCode: over.sportCode ?? "FOOT",
      selectionName,
      initialOdds: 2,
      targetOdds: over.targetOdds ?? null,
      startTime: over.startTime ?? daysFromNow(2),
    },
  });
}

/** A fake sports API (prices per event, or an error), a fake presence, and recorders for what the run sends. */
function harness(options: { now?: Date; maxItems?: number; emailsEnabled?: boolean; gate?: (inner: OddsEmailGate) => OddsEmailGate } = {}) {
  // A fresh limit per test, with a clock the test can move (3 hours between emails, the default).
  const store = memoryGateStore();
  const realGate = createOddsEmailGate(store);
  const gate = options.gate ? options.gate(realGate) : realGate;
  const failEmails = { count: 0 };
  const prices = new Map<string, Record<string, string> | Error>();
  const online = new Set<string>();
  const notified: { clerkId: string; notification: Record<string, unknown> & { message: string } }[] = [];
  const emailed: { user: OddsUser; movements: OddsMovement[] }[] = [];
  const fetchOdds = vi.fn(async (eventId: string, _marketType: string) => {
    const answer = prices.get(eventId);
    if (answer instanceof Error) throw answer;
    return answer ? oddsBody(answer) : { success: true, data: {} };
  });
  const run = async () => {
    // Snapshots are ordered by capture time (millisecond precision): keep runs apart.
    await new Promise((resolve) => setTimeout(resolve, 5));
    return runOddsWatchlist({
      db,
      now: options.now,
      maxItems: options.maxItems,
      fetchOdds,
      isOnline: async (clerkId) => online.has(clerkId),
      notify: (clerkId, notification) => void notified.push({ clerkId, notification }),
      sendEmail: async (user, movements) => {
        if (failEmails.count > 0) {
          failEmails.count--;
          throw new Error("Redis is unreachable; the email was not queued");
        }
        emailed.push({ user, movements });
      },
      emailsEnabled: options.emailsEnabled,
      emailGate: gate,
    });
  };
  const hours = (n: number) => store.advance(n * 60 * 60 * 1000);
  return { prices, online, notified, emailed, fetchOdds, run, hours, failEmails };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.oddsSnapshot.deleteMany({ where: { eventId: { in: eventIds.splice(0) } } });
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("runOddsWatchlist", () => {
  it("the first snapshot of an event sends nothing; a move on the next run notifies everyone and emails the offline user", async () => {
    const event = newEvent();
    const onlineUser = await newUser();
    const offlineUser = await newUser();
    await watch(onlineUser.id, event, "Home");
    await watch(offlineUser.id, event, "Home");
    const h = harness();
    h.online.add(onlineUser.clerkId);

    h.prices.set(event, { Home: "2.10", Away: "3.40" });
    const first = await h.run();
    expect(first).toMatchObject({ selectionsWatched: 2, eventsChecked: 1, notificationsSent: 0, usersEmailed: 0, allFailed: false });
    expect(await db.oddsSnapshot.count({ where: { eventId: event } })).toBe(1);

    h.prices.set(event, { Home: "2.40", Away: "3.40" });
    const second = await h.run();
    expect(second).toMatchObject({ eventsChecked: 1, notificationsSent: 2, usersEmailed: 1, emailsFailed: 0 });

    expect(h.notified.map((n) => n.clerkId).sort()).toEqual([onlineUser.clerkId, offlineUser.clerkId].sort());
    expect(h.notified[0]!.notification).toMatchObject({
      type: "odds_movement",
      title: "Cuotas en movimiento: Home",
      message: "Las cuotas de Home en América v Chivas subieron de 2.10 a 2.40 (+14.3%)",
      data: { eventId: event, selectionName: "Home", previousOdds: 2.1, currentOdds: 2.4, change: 0.3, changePercent: 14.3, targetHit: false },
    });
    // Only the offline user is emailed.
    expect(h.emailed).toHaveLength(1);
    expect(h.emailed[0]!.user).toMatchObject({ id: offlineUser.id, clerkId: offlineUser.clerkId, email: offlineUser.email, firstName: "Ana" });
    expect(h.emailed[0]!.movements).toEqual([expect.objectContaining({ selectionName: "Home", previousOdds: 2.1, currentOdds: 2.4 })]);
    expect(await db.oddsSnapshot.count({ where: { eventId: event } })).toBe(2);
  });

  it("an offline user gets one email listing all their moves, across events", async () => {
    const [event1, event2] = [newEvent(), newEvent()];
    const user = await newUser();
    await watch(user.id, event1, "Home", { eventName: "A v B" });
    await watch(user.id, event1, "Away", { eventName: "A v B" });
    await watch(user.id, event2, "Over 2.5", { eventName: "C v D" });
    const h = harness();

    h.prices.set(event1, { Home: "2.00", Away: "3.00" });
    h.prices.set(event2, { "Over 2.5": "1.80" });
    await h.run();
    h.prices.set(event1, { Home: "2.50", Away: "2.60" });
    h.prices.set(event2, { "Over 2.5": "1.85" }); // under the threshold
    const stats = await h.run();

    expect(stats).toMatchObject({ notificationsSent: 2, usersEmailed: 1 });
    expect(h.emailed).toHaveLength(1);
    expect(h.emailed[0]!.movements.map((m) => m.selectionName).sort()).toEqual(["Away", "Home"]);
  });

  it("a target crossing alerts with the target reason and flag", async () => {
    const event = newEvent();
    const user = await newUser();
    await watch(user.id, event, "Home", { targetOdds: 2 });
    const h = harness();
    h.prices.set(event, { Home: "2.08" });
    await h.run();
    h.prices.set(event, { Home: "1.98" });
    await h.run();

    expect(h.notified[0]!.notification.message).toBe("Las cuotas de Home en América v Chivas alcanzaron tu objetivo de 2.00 (ahora 1.98)");
    expect(h.emailed[0]!.movements[0]).toMatchObject({ targetHit: true, targetOdds: 2 });
  });

  it("users with oddsAlerts off are not told; deleted users aren't read at all", async () => {
    const event = newEvent();
    const optedOut = await newUser({ oddsAlerts: false });
    const deleted = await newUser({ deleted: true });
    const active = await newUser();
    for (const u of [optedOut, deleted, active]) await watch(u.id, event, "Home");
    const h = harness();

    h.prices.set(event, { Home: "2.00" });
    const first = await h.run();
    expect(first.selectionsWatched).toBe(2); // the deleted user's item isn't read
    h.prices.set(event, { Home: "2.50" });
    await h.run();

    expect(h.notified.map((n) => n.clerkId)).toEqual([active.clerkId]);
    expect(h.emailed.map((e) => e.user.id)).toEqual([active.id]);
  });

  it("fetches an event watched by several users once, with the market type of its sport", async () => {
    const [football, basketball, other] = [newEvent(), newEvent(), newEvent()];
    const [a, b] = [await newUser(), await newUser()];
    await watch(a.id, football, "Home", { sportCode: "FOOT" });
    await watch(b.id, football, "Away", { sportCode: "FOOT" });
    await watch(a.id, basketball, "Lakers", { sportCode: "BASK" });
    await watch(a.id, other, "X", { sportCode: "football" });
    const h = harness();

    await h.run();

    expect(h.fetchOdds).toHaveBeenCalledTimes(3);
    expect(h.fetchOdds).toHaveBeenCalledWith(football, "MRES");
    expect(h.fetchOdds).toHaveBeenCalledWith(basketball, "H2HT");
    expect(h.fetchOdds).toHaveBeenCalledWith(other, "MRES"); // unknown sport code: the default
  });

  it("a failing event doesn't stop the others, and is reported", async () => {
    const [good, bad] = [newEvent(), newEvent()];
    const user = await newUser();
    await watch(user.id, good, "Home");
    await watch(user.id, bad, "Home");
    const h = harness();
    h.prices.set(good, { Home: "2.00" });
    h.prices.set(bad, new Error("GET /api/sports/event/x/odds answered 503: Sports service is busy"));
    await h.run();
    h.prices.set(good, { Home: "2.60" });

    const stats = await h.run();

    expect(stats).toMatchObject({ eventsChecked: 2, eventsFailed: 1, eventsGone: 0, notificationsSent: 1, allFailed: false, firstError: expect.stringContaining("503") });
  });

  it("when every event fails the run says so (allFailed); an event the API no longer knows (404) is not a failure", async () => {
    const [a, b, gone] = [newEvent(), newEvent(), newEvent()];
    const user = await newUser();
    for (const e of [a, b, gone]) await watch(user.id, e, "Home");
    const h = harness();
    h.prices.set(a, new Error("fetch failed"));
    h.prices.set(b, new Error("fetch failed"));
    h.prices.set(gone, new OddsEventNotFoundError(gone));

    expect(await h.run()).toMatchObject({ eventsChecked: 3, eventsFailed: 2, eventsGone: 1, allFailed: true, firstError: "fetch failed" });

    h.prices.set(a, { Home: "2.00" });
    expect(await h.run()).toMatchObject({ eventsFailed: 1, eventsGone: 1, allFailed: false });
  });

  it("only gone events is a quiet run, not a failure", async () => {
    const gone = newEvent();
    await watch((await newUser()).id, gone, "Home");
    const h = harness();
    h.prices.set(gone, new OddsEventNotFoundError(gone));
    expect(await h.run()).toMatchObject({ eventsChecked: 1, eventsFailed: 0, eventsGone: 1, allFailed: false });
  });

  it("an answer without prices adds no snapshot", async () => {
    const event = newEvent();
    await watch((await newUser()).id, event, "Home");
    const h = harness(); // no prices for the event: the answer has no Sport
    expect(await h.run()).toMatchObject({ eventsChecked: 1, eventsFailed: 0, notificationsSent: 0 });
    expect(await db.oddsSnapshot.count({ where: { eventId: event } })).toBe(0);
  });

  it("an event whose selection is gone from the new answer, or has an unreadable price, is skipped", async () => {
    const event = newEvent();
    await watch((await newUser()).id, event, "Home");
    const h = harness();
    h.prices.set(event, { Home: "2.00" });
    await h.run();
    h.prices.set(event, { Away: "3.00" });
    await h.run();
    h.prices.set(event, { Home: "abc" });
    await h.run();
    expect(h.notified).toHaveLength(0);
  });

  it("games that have started aren't read; items 24 h after kick-off are deleted", async () => {
    const [started, expired, upcoming] = [newEvent(), newEvent(), newEvent()];
    const user = await newUser();
    await watch(user.id, started, "Home", { startTime: new Date(Date.now() - 60 * 60 * 1000) });
    const old = await watch(user.id, expired, "Home", { startTime: new Date(Date.now() - 25 * 60 * 60 * 1000) });
    await watch(user.id, upcoming, "Home");
    const h = harness();

    const stats = await h.run();

    expect(stats).toMatchObject({ selectionsWatched: 1, eventsChecked: 1, itemsExpired: expect.any(Number) });
    expect(stats.itemsExpired).toBeGreaterThanOrEqual(1);
    expect(h.fetchOdds).toHaveBeenCalledTimes(1);
    expect(h.fetchOdds).toHaveBeenCalledWith(upcoming, "MRES");
    expect(await db.watchlistItem.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await db.watchlistItem.count({ where: { userId: user.id } })).toBe(2); // started (kept for 24 h) and upcoming
  });

  it("deletes snapshots older than 24 h, even when nothing is watched", async () => {
    const event = newEvent();
    const stale = await db.oddsSnapshot.create({ data: { eventId: event, marketType: "MRES", selections: [], capturedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    const fresh = await db.oddsSnapshot.create({ data: { eventId: event, marketType: "MRES", selections: [], capturedAt: new Date(Date.now() - 23 * 60 * 60 * 1000) } });

    const stats = await harness().run();

    expect(stats.snapshotsDeleted).toBeGreaterThanOrEqual(1);
    expect(await db.oddsSnapshot.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(await db.oddsSnapshot.findUnique({ where: { id: fresh.id } })).not.toBeNull();
  });

  it("an email that can't be queued is counted and doesn't stop the other users' emails", async () => {
    const event = newEvent();
    const [a, b] = [await newUser(), await newUser()];
    await watch(a.id, event, "Home");
    await watch(b.id, event, "Home");
    const h = harness();
    const sent: string[] = [];
    h.prices.set(event, { Home: "2.00" });
    await h.run();
    h.prices.set(event, { Home: "2.50" });

    const stats = await (async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return runOddsWatchlist({
        db,
        fetchOdds: h.fetchOdds,
        isOnline: async () => false,
        notify: () => {},
        sendEmail: async (user) => {
          if (user.id === a.id) throw new Error("Redis is unreachable; the email was not queued");
          sent.push(user.id);
        },
      });
    })();

    expect(stats).toMatchObject({ usersEmailed: 1, emailsFailed: 1, notificationsSent: 2 });
    expect(sent).toEqual([b.id]);
  });

  it("reads at most maxItems and warns when it hits the cap", async () => {
    const user = await newUser();
    for (let i = 0; i < 3; i++) await watch(user.id, newEvent(), "Home", { startTime: daysFromNow(2 + i) });
    const h = harness({ maxItems: 2 });

    expect(await h.run()).toMatchObject({ selectionsWatched: 2, eventsChecked: 2 });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("hit the watchlist cap (2)"));
  });

  it("checks at most 3 events at the same time", async () => {
    const user = await newUser();
    for (let i = 0; i < 8; i++) await watch(user.id, newEvent(), "Home", { startTime: daysFromNow(2 + i) });
    let active = 0;
    let peak = 0;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await runOddsWatchlist({
      db,
      fetchOdds: async () => {
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active--;
        return { success: true, data: {} };
      },
    });
    expect(peak).toBe(3);
  });

  it("reads the market of the sport's type when the answer lists many (the sports service returns them all)", async () => {
    const event = newEvent();
    const user = await newUser();
    await watch(user.id, event, "Home");
    // An unrelated market comes first and also has a "Home"; the match result (MRES) comes second.
    let home = "2.00";
    const answer = () => ({
      success: true,
      data: {
        Sport: {
          SBClass: { SBType: { Ev: { Mkt: [{ mkt_sort: "HCTG", Seln: [{ name: "Home", Price: { dec_prc: "5.00" } }] }, { mkt_sort: "MRES", Seln: [{ name: "Home", Price: { dec_prc: home } }] }] } } },
        },
      },
    });
    const notified: string[] = [];
    const run = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return runOddsWatchlist({ db, fetchOdds: async () => answer(), isOnline: async () => true, notify: (clerkId) => void notified.push(clerkId), sendEmail: async () => {} });
    };

    await run();
    expect((await db.oddsSnapshot.findFirstOrThrow({ where: { eventId: event } })).selections).toEqual([{ name: "Home", dec_prc: "2.00" }]);
    home = "2.50";
    expect(await run()).toMatchObject({ notificationsSent: 1 });
    expect(notified).toEqual([user.clerkId]);
  });

  describe("the limit on odds emails (at most one per user every 3 hours)", () => {
    const sel = (h: ReturnType<typeof harness>, event: string, home: string) => h.prices.set(event, { Home: home });

    it("a user whose price keeps moving gets one email, then none until the interval passes, and then one with the moves they missed combined", async () => {
      const event = newEvent();
      await watch((await newUser()).id, event, "Home");
      const h = harness();

      sel(h, event, "2.00");
      await h.run();
      sel(h, event, "2.40");
      expect(await h.run()).toMatchObject({ notificationsSent: 1, usersEmailed: 1, emailsThrottled: 0 });
      expect(h.emailed).toHaveLength(1);
      expect(h.emailed[0]!.movements[0]).toMatchObject({ previousOdds: 2, currentOdds: 2.4 });

      sel(h, event, "2.80");
      expect(await h.run()).toMatchObject({ notificationsSent: 1, usersEmailed: 0, emailsThrottled: 1 });
      sel(h, event, "3.10");
      expect(await h.run()).toMatchObject({ notificationsSent: 1, usersEmailed: 0, emailsThrottled: 1 });
      expect(h.emailed).toHaveLength(1); // still just the first email
      expect(h.notified).toHaveLength(3); // the live event isn't limited: online users still get every move

      h.hours(3);
      sel(h, event, "3.50");
      expect(await h.run()).toMatchObject({ usersEmailed: 1, emailsThrottled: 0 });
      expect(h.emailed).toHaveLength(2);
      // From the price in their last email (2.40) to the newest (3.50), as one move.
      expect(h.emailed[1]!.movements).toEqual([expect.objectContaining({ selectionName: "Home", previousOdds: 2.4, currentOdds: 3.5, change: 1.1, changePercent: 45.8 })]);
    });

    it("moves that cancel out while the user waited aren't emailed", async () => {
      const event = newEvent();
      await watch((await newUser()).id, event, "Home");
      const h = harness();
      sel(h, event, "2.00");
      await h.run();
      sel(h, event, "2.40");
      await h.run(); // emailed
      sel(h, event, "2.80");
      await h.run(); // held
      sel(h, event, "2.42");
      await h.run(); // held: net 2.40 -> 2.42

      h.hours(3);
      sel(h, event, "2.20"); // net 2.40 -> 2.20 is a real move again
      expect(await h.run()).toMatchObject({ usersEmailed: 1 });
      expect(h.emailed[1]!.movements[0]).toMatchObject({ previousOdds: 2.4, currentOdds: 2.2 });
    });

    it("an email whose moves cancelled out entirely is skipped and doesn't use up the interval", async () => {
      const event = newEvent();
      await watch((await newUser()).id, event, "Home");
      const h = harness();
      sel(h, event, "2.00");
      await h.run();
      sel(h, event, "2.40");
      await h.run(); // emailed (2.00 -> 2.40)
      sel(h, event, "2.80");
      await h.run(); // held (2.40 -> 2.80)
      sel(h, event, "2.40");
      await h.run(); // held (2.80 -> 2.40): net 2.40 -> 2.40

      h.hours(3);
      sel(h, event, "2.41"); // 0.01: no alert at all
      expect(await h.run()).toMatchObject({ notificationsSent: 0, usersEmailed: 0 });
      sel(h, event, "2.40");
      await h.run();
      // The held move cancelled out, so nothing is kept and the next real move is emailed at once.
      sel(h, event, "3.00");
      expect(await h.run()).toMatchObject({ usersEmailed: 1 });
      expect(h.emailed[1]!.movements[0]).toMatchObject({ previousOdds: 2.4, currentOdds: 3 });
    });

    it("the limit is per user", async () => {
      const event = newEvent();
      const [a, b] = [await newUser(), await newUser()];
      await watch(a.id, event, "Home");
      const h = harness();
      sel(h, event, "2.00");
      await h.run();
      sel(h, event, "2.40");
      await h.run(); // a is emailed
      await watch(b.id, event, "Home");
      sel(h, event, "2.80");
      expect(await h.run()).toMatchObject({ usersEmailed: 1, emailsThrottled: 1 }); // b isn't held back by a's email
      expect(h.emailed.map((e) => e.user.id)).toEqual([a.id, b.id]);
    });

    it("an email that can't be queued doesn't use up the interval; its moves go in the next one", async () => {
      const event = newEvent();
      await watch((await newUser()).id, event, "Home");
      const h = harness();
      sel(h, event, "2.00");
      await h.run();
      h.failEmails.count = 1;
      sel(h, event, "2.40");
      expect(await h.run()).toMatchObject({ usersEmailed: 0, emailsFailed: 1, emailsThrottled: 0 });

      sel(h, event, "2.80"); // no waiting: the failed email didn't count
      expect(await h.run()).toMatchObject({ usersEmailed: 1, emailsFailed: 0, emailsThrottled: 0 });
      expect(h.emailed[0]!.movements[0]).toMatchObject({ previousOdds: 2, currentOdds: 2.8 });
    });

    it("a limit that can't be checked is a failed email for that user only", async () => {
      const event = newEvent();
      const [a, b] = [await newUser(), await newUser()];
      await watch(a.id, event, "Home");
      await watch(b.id, event, "Home");
      const h = harness({
        gate: (inner) => ({
          admit: async (userId, movements) => {
            if (userId === a.id) throw new Error("Connection is closed.");
            return inner.admit(userId, movements);
          },
          release: inner.release,
        }),
      });
      sel(h, event, "2.00");
      await h.run();
      sel(h, event, "2.50");

      expect(await h.run()).toMatchObject({ usersEmailed: 1, emailsFailed: 1, notificationsSent: 2 });
      expect(h.emailed.map((e) => e.user.id)).toEqual([b.id]);
    });

    it("with emails off, online users still get the live event, offline users get no email, and nothing is kept for later", async () => {
      const event = newEvent();
      const [offline, online] = [await newUser(), await newUser()];
      await watch(offline.id, event, "Home");
      await watch(online.id, event, "Home");
      const h = harness({ emailsEnabled: false });
      h.online.add(online.clerkId);
      sel(h, event, "2.00");
      await h.run();
      sel(h, event, "2.50");

      expect(await h.run()).toMatchObject({ notificationsSent: 2, usersEmailed: 0, emailsSkipped: 1, emailsThrottled: 0 });
      expect(h.emailed).toHaveLength(0);
      expect(h.notified.map((n) => n.clerkId).sort()).toEqual([offline.clerkId, online.clerkId].sort());
    });
  });

  it("a run with nothing watched is quiet", async () => {
    const h = harness();
    const stats = await h.run();
    expect(stats).toMatchObject({ eventsChecked: 0, eventsFailed: 0, allFailed: false, notificationsSent: 0 });
    expect(h.fetchOdds).not.toHaveBeenCalled();
  });
});

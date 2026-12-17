import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createUserFromClerk } from "../users";
import { checkOddsWatchlist, oddsAlertsEnabled, oddsEmailsEnabled, MARKET_TYPE_BY_SPORT, type OddsNotification, type OddsWatchlistDeps } from "./check";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];
const eventIds: string[] = [];
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const HOUR = 3_600_000;

type Prices = Record<string, number>;
const oddsBody = (prices: Prices) => ({
  success: true,
  data: { Sport: { SBClass: { SBType: { Ev: { Mkt: { Seln: Object.entries(prices).map(([name, p]) => ({ name, Price: { dec_prc: p.toFixed(2) } })) } } } } } },
});

async function newUser(over: { alerts?: boolean; oddsAlerts?: boolean; deleted?: boolean } = {}) {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "", signupMethod: "email" }, db);
  if (over.oddsAlerts === false) await db.userPreferences.update({ where: { userId: user.id }, data: { oddsAlerts: false } });
  if (over.alerts === false) await db.userPreferences.update({ where: { userId: user.id }, data: { alerts: false } });
  if (over.deleted) await db.user.update({ where: { id: user.id }, data: { status: "DELETED", deletedAt: new Date() } });
  return user;
}

function newEvent(): string {
  const id = `evt_${randomUUID()}`;
  eventIds.push(id);
  return id;
}

async function watch(userId: string, eventId: string, selectionName: string, over: { sportCode?: string; targetOdds?: number; startTime?: Date; eventName?: string } = {}) {
  return db.watchlistItem.create({
    data: {
      userId,
      eventId,
      eventName: over.eventName ?? "Chivas vs América",
      sportCode: over.sportCode ?? "FOOT",
      selectionName,
      initialOdds: 2,
      targetOdds: over.targetOdds ?? null,
      startTime: over.startTime ?? new Date(Date.now() + 2 * 24 * HOUR),
    },
  });
}

/** A world where each event's current odds are set by the test; unknown events (other tests' rows) have none. */
function harness(odds: Map<string, Prices>, online: Set<string> = new Set()) {
  const notifications: { clerkId: string; notification: OddsNotification }[] = [];
  const emails: { email: string; movements: unknown[] }[] = [];
  const fetchOdds = vi.fn(async (eventId: string, _marketType: string) => (odds.has(eventId) ? oddsBody(odds.get(eventId)!) : {}));
  const deps: OddsWatchlistDeps = {
    db,
    fetchOdds,
    notify: async (clerkId, notification) => {
      notifications.push({ clerkId, notification });
      return { websocket: online.has(clerkId) };
    },
    sendEmail: async (user, movements) => void emails.push({ email: user.email, movements }),
    log: quiet,
  };
  const mine = <T extends { clerkId: string }>(list: T[]) => list.filter((entry) => clerkIds.includes(entry.clerkId));
  return { deps, fetchOdds, notifications, emails, mine };
}

afterEach(async () => {
  await db.oddsSnapshot.deleteMany({ where: { eventId: { in: eventIds.splice(0) } } });
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("checkOddsWatchlist", () => {
  it("the first check only stores a snapshot; nobody is notified", async () => {
    const user = await newUser();
    const event = newEvent();
    await watch(user.id, event, "Chivas");
    const h = harness(new Map([[event, { Chivas: 2.0, América: 3.0 }]]));

    const stats = await checkOddsWatchlist(h.deps);

    expect(stats.eventsChecked).toBeGreaterThanOrEqual(1);
    expect(h.notifications).toEqual([]);
    const snapshots = await db.oddsSnapshot.findMany({ where: { eventId: event } });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ marketType: "MRES", selections: [{ name: "Chivas", dec_prc: "2.00" }, { name: "América", dec_prc: "3.00" }] });
  });

  it("notifies when the price moves by 0.15 or more (absolute, not a percentage), with laneta-server's wording", async () => {
    const user = await newUser();
    const [up, down, small] = [newEvent(), newEvent(), newEvent()];
    await watch(user.id, up, "Chivas", { eventName: "Match Up" });
    await watch(user.id, down, "Chivas", { eventName: "Match Down" });
    await watch(user.id, small, "Chivas", { eventName: "Match Small" });
    const odds = new Map<string, Prices>([[up, { Chivas: 1.8 }], [down, { Chivas: 2.0 }], [small, { Chivas: 2.0 }]]);
    const h = harness(odds, new Set([user.clerkId]));
    await checkOddsWatchlist(h.deps);
    await sleep(5);

    odds.set(up, { Chivas: 2.1 }); // +0.30
    odds.set(down, { Chivas: 1.75 }); // -0.25
    odds.set(small, { Chivas: 2.14 }); // +0.14: under the threshold
    await checkOddsWatchlist(h.deps);

    const sent = h.mine(h.notifications);
    expect(sent).toHaveLength(2);
    const byEvent = Object.fromEntries(sent.map((s) => [s.notification.data.eventName, s.notification]));
    expect(byEvent["Match Up"]).toEqual({
      type: "odds_movement",
      title: "Cuotas en movimiento: Chivas",
      message: "Las cuotas de Chivas en Match Up subieron de 1.80 a 2.10 (+16.7%)",
      data: { eventId: up, selectionName: "Chivas", eventName: "Match Up", previousOdds: 1.8, currentOdds: 2.1, change: 0.3, changePercent: 16.7, targetOdds: null, targetHit: false },
    });
    expect(byEvent["Match Down"]?.message).toBe("Las cuotas de Chivas en Match Down bajaron de 2.00 a 1.75 (-12.5%)");
    expect(byEvent["Match Small"]).toBeUndefined();
  });

  it("an exact 0.15 move notifies", async () => {
    const user = await newUser();
    const event = newEvent();
    await watch(user.id, event, "Chivas");
    const odds = new Map<string, Prices>([[event, { Chivas: 2.0 }]]);
    const h = harness(odds);
    await checkOddsWatchlist(h.deps);
    await sleep(5);
    odds.set(event, { Chivas: 2.15 });
    await checkOddsWatchlist(h.deps);
    expect(h.mine(h.notifications)).toHaveLength(1);
  });

  it("notifies when the price crosses the target (down or up), with the target message even for a small move", async () => {
    const user = await newUser();
    const [down, up, notCrossed] = [newEvent(), newEvent(), newEvent()];
    await watch(user.id, down, "Chivas", { targetOdds: 1.9, eventName: "Down" });
    await watch(user.id, up, "Chivas", { targetOdds: 2.05, eventName: "Up" });
    await watch(user.id, notCrossed, "Chivas", { targetOdds: 1.5, eventName: "Far" });
    const odds = new Map<string, Prices>([[down, { Chivas: 1.95 }], [up, { Chivas: 2.0 }], [notCrossed, { Chivas: 2.0 }]]);
    const h = harness(odds);
    await checkOddsWatchlist(h.deps);
    await sleep(5);

    odds.set(down, { Chivas: 1.9 }); // 1.95 -> 1.90: reaches the target (-0.05, under the threshold)
    odds.set(up, { Chivas: 2.1 }); // 2.00 -> 2.10: crosses 2.05 upwards (+0.10)
    odds.set(notCrossed, { Chivas: 1.9 }); // moves 0.10 but doesn't reach 1.50
    await checkOddsWatchlist(h.deps);

    const sent = Object.fromEntries(h.mine(h.notifications).map((s) => [s.notification.data.eventName, s.notification]));
    expect(sent["Down"]?.message).toBe("Las cuotas de Chivas en Down alcanzaron tu objetivo de 1.90 (ahora 1.90)");
    expect(sent["Down"]?.data).toMatchObject({ targetHit: true, targetOdds: 1.9, change: -0.05 });
    expect(sent["Up"]?.message).toBe("Las cuotas de Chivas en Up alcanzaron tu objetivo de 2.05 (ahora 2.10)");
    expect(sent["Far"]).toBeUndefined();
  });

  it("the target message wins over the threshold wording when both apply", async () => {
    const user = await newUser();
    const event = newEvent();
    await watch(user.id, event, "Chivas", { targetOdds: 2.5 });
    const odds = new Map<string, Prices>([[event, { Chivas: 2.0 }]]);
    const h = harness(odds);
    await checkOddsWatchlist(h.deps);
    await sleep(5);
    odds.set(event, { Chivas: 2.6 });
    await checkOddsWatchlist(h.deps);
    const [only] = h.mine(h.notifications);
    expect(only?.notification.message).toContain("alcanzaron tu objetivo de 2.50 (ahora 2.60)");
    expect(only?.notification.data.targetHit).toBe(true);
  });

  it("skips users with oddsAlerts off, deleted users, and selections that disappeared or have no price", async () => {
    const [off, gone, on] = [await newUser({ oddsAlerts: false }), await newUser({ deleted: true }), await newUser()];
    const event = newEvent();
    await watch(off.id, event, "Chivas");
    await watch(gone.id, event, "Chivas");
    await watch(on.id, event, "Chivas");
    await watch(on.id, event, "Missing"); // not in the odds
    await watch(on.id, event, "Zero"); // price 0
    const odds = new Map<string, Prices>([[event, { Chivas: 2.0, Zero: 0 }]]);
    const h = harness(odds);
    await checkOddsWatchlist(h.deps);
    await sleep(5);
    odds.set(event, { Chivas: 2.5, Zero: 1.5 });
    await checkOddsWatchlist(h.deps);
    expect(h.mine(h.notifications).map((n) => n.clerkId)).toEqual([on.clerkId]);
  });

  it("oddsAlerts gates the notification; alerts (email) gates only the offline email", async () => {
    const [emailOff, bothOff, subOff, on] = [await newUser({ alerts: false }), await newUser({ alerts: false, oddsAlerts: false }), await newUser({ oddsAlerts: false }), await newUser()];
    const event = newEvent();
    for (const user of [emailOff, bothOff, subOff, on]) await watch(user.id, event, "Chivas");
    const odds = new Map<string, Prices>([[event, { Chivas: 2.0 }]]);
    const h = harness(odds);
    await checkOddsWatchlist(h.deps);
    await sleep(5);
    odds.set(event, { Chivas: 2.5 });
    await checkOddsWatchlist(h.deps);
    // All four are offline: emailOff still gets the socket notification, but only `on` is emailed.
    expect(h.mine(h.notifications).map((n) => n.clerkId).sort()).toEqual([emailOff.clerkId, on.clerkId].sort());
    const mine = h.emails.filter((e) => [emailOff, bothOff, subOff, on].some((u) => u.email === e.email));
    expect(mine.map((e) => e.email)).toEqual([on.email]);
  });

  it("emails offline users once, with all their movements; online users get no email", async () => {
    const [offline, online] = [await newUser(), await newUser()];
    const [a, b] = [newEvent(), newEvent()];
    for (const user of [offline, online]) {
      await watch(user.id, a, "Chivas", { eventName: "A" });
      await watch(user.id, b, "América", { eventName: "B" });
    }
    const odds = new Map<string, Prices>([[a, { Chivas: 2.0 }], [b, { América: 3.0 }]]);
    const h = harness(odds, new Set([online.clerkId]));
    await checkOddsWatchlist(h.deps);
    await sleep(5);
    odds.set(a, { Chivas: 2.3 });
    odds.set(b, { América: 2.7 });
    const stats = await checkOddsWatchlist(h.deps);

    expect(h.mine(h.notifications)).toHaveLength(4); // everyone is notified in-app
    const mine = h.emails.filter((e) => e.email === offline.email || e.email === online.email);
    expect(mine.map((e) => e.email)).toEqual([offline.email]);
    expect(mine[0]!.movements).toHaveLength(2);
    expect(stats.emailsSent).toBeGreaterThanOrEqual(1);
  });

  it("a failing email is logged and doesn't stop the others", async () => {
    const [first, second] = [await newUser(), await newUser()];
    const event = newEvent();
    await watch(first.id, event, "Chivas");
    await watch(second.id, event, "Chivas");
    const odds = new Map<string, Prices>([[event, { Chivas: 2.0 }]]);
    const h = harness(odds);
    const error = vi.fn();
    h.deps.log = { ...quiet, error };
    h.deps.sendEmail = async (user) => {
      if (user.email === first.email) throw new Error("queue down");
      h.emails.push({ email: user.email, movements: [] });
    };
    await checkOddsWatchlist(h.deps);
    await sleep(5);
    odds.set(event, { Chivas: 2.5 });
    await checkOddsWatchlist(h.deps);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(first.id), "queue down");
    expect(error).not.toHaveBeenCalledWith(expect.stringContaining(first.email), expect.anything());
    expect(h.emails.map((e) => e.email)).toContain(second.email);
  });

  it("asks for the market type of the sport (MKT_SORT_MAP), MRES for an unknown one", async () => {
    const user = await newUser();
    const [basket, tennis, unknown] = [newEvent(), newEvent(), newEvent()];
    await watch(user.id, basket, "Lakers", { sportCode: "BASK" });
    await watch(user.id, tennis, "Nadal", { sportCode: "TENN" });
    await watch(user.id, unknown, "X", { sportCode: "CURL" });
    const odds = new Map<string, Prices>([[basket, { Lakers: 1.5 }], [tennis, { Nadal: 1.5 }], [unknown, { X: 1.5 }]]);
    const h = harness(odds);
    await checkOddsWatchlist(h.deps);
    expect(h.fetchOdds).toHaveBeenCalledWith(basket, "H2HT");
    expect(h.fetchOdds).toHaveBeenCalledWith(tennis, "HTOH");
    expect(h.fetchOdds).toHaveBeenCalledWith(unknown, "MRES");
    expect(MARKET_TYPE_BY_SPORT).toEqual({ FOOT: "MRES", BASK: "H2HT", BASE: "HHTT", TENN: "HTOH", AMFO: "H2HT", POLI: "MRES", ESPS: "MRES", BOXI: "MREP" });
    expect((await db.oddsSnapshot.findFirstOrThrow({ where: { eventId: basket } })).marketType).toBe("H2HT");
  });

  it("compares the prices of the sport's market when the answer lists several (the sports service returns them all)", async () => {
    const user = await newUser();
    const event = newEvent();
    await watch(user.id, event, "Lakers", { sportCode: "BASK", eventName: "Lakers vs Celtics" });
    const markets = (h2ht: number) => ({
      success: true,
      data: { Sport: { SBClass: { SBType: { Ev: { Mkt: [
        { mkt_sort: "HCAP", Seln: [{ name: "Lakers", Price: { dec_prc: "1.90" } }] },
        { mkt_sort: "H2HT", Seln: [{ name: "Lakers", Price: { dec_prc: h2ht.toFixed(2) } }] },
      ] } } } } },
    });
    let h2ht = 1.5;
    const h = harness(new Map(), new Set([user.clerkId]));
    h.deps.fetchOdds = async () => markets(h2ht);
    await checkOddsWatchlist(h.deps);
    await sleep(5);

    h2ht = 1.8; // the money line moved; the first market (handicap) didn't
    await checkOddsWatchlist(h.deps);

    const sent = h.mine(h.notifications);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.notification.data).toMatchObject({ previousOdds: 1.5, currentOdds: 1.8 });
  });

  it("checks each event once however many users watch it, three at a time at most", async () => {
    const users = [await newUser(), await newUser()];
    const events = Array.from({ length: 7 }, newEvent);
    for (const event of events) for (const user of users) await watch(user.id, event, "Chivas");
    let running = 0;
    let peak = 0;
    const h = harness(new Map());
    h.fetchOdds.mockImplementation(async (eventId: string) => {
      running += 1;
      peak = Math.max(peak, running);
      await sleep(10);
      running -= 1;
      return events.includes(eventId) ? oddsBody({ Chivas: 2 }) : {};
    });
    await checkOddsWatchlist(h.deps);
    for (const event of events) expect(h.fetchOdds.mock.calls.filter(([id]) => id === event)).toHaveLength(1);
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it("a failing or empty event is skipped; the other events are still checked", async () => {
    const user = await newUser();
    const [broken, empty, good] = [newEvent(), newEvent(), newEvent()];
    for (const event of [broken, empty, good]) await watch(user.id, event, "Chivas");
    const h = harness(new Map([[good, { Chivas: 2.0 }]]));
    const error = vi.fn();
    h.deps.log = { ...quiet, error };
    h.fetchOdds.mockImplementation(async (eventId: string) => {
      if (eventId === broken) throw new Error("upstream 503");
      return eventId === good ? oddsBody({ Chivas: 2.0 }) : {};
    });
    await checkOddsWatchlist(h.deps);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(broken), "upstream 503");
    expect(await db.oddsSnapshot.count({ where: { eventId: good } })).toBe(1);
    expect(await db.oddsSnapshot.count({ where: { eventId: { in: [broken, empty] } } })).toBe(0);
  });

  it("only games that haven't started are checked", async () => {
    const user = await newUser();
    const [started, upcoming] = [newEvent(), newEvent()];
    await watch(user.id, started, "Chivas", { startTime: new Date(Date.now() - HOUR) });
    await watch(user.id, upcoming, "Chivas");
    const h = harness(new Map([[started, { Chivas: 2 }], [upcoming, { Chivas: 2 }]]));
    await checkOddsWatchlist(h.deps);
    expect(h.fetchOdds.mock.calls.map(([id]) => id)).toContain(upcoming);
    expect(h.fetchOdds.mock.calls.map(([id]) => id)).not.toContain(started);
  });

  it("deletes snapshots older than 24 h and watched games that started over 24 h ago, keeping the rest", async () => {
    const user = await newUser();
    const [oldEvent, recentEvent] = [newEvent(), newEvent()];
    const expired = await watch(user.id, oldEvent, "Chivas", { startTime: new Date(Date.now() - 25 * HOUR) });
    const justStarted = await watch(user.id, recentEvent, "Chivas", { startTime: new Date(Date.now() - 23 * HOUR) });
    await db.oddsSnapshot.create({ data: { eventId: oldEvent, marketType: "MRES", selections: [], capturedAt: new Date(Date.now() - 25 * HOUR) } });
    await db.oddsSnapshot.create({ data: { eventId: recentEvent, marketType: "MRES", selections: [], capturedAt: new Date(Date.now() - 23 * HOUR) } });
    await checkOddsWatchlist(harness(new Map()).deps);
    expect(await db.watchlistItem.findUnique({ where: { id: expired.id } })).toBeNull();
    expect(await db.watchlistItem.findUnique({ where: { id: justStarted.id } })).not.toBeNull();
    expect(await db.oddsSnapshot.count({ where: { eventId: oldEvent } })).toBe(0);
    expect(await db.oddsSnapshot.count({ where: { eventId: recentEvent } })).toBe(1);
  });

  it("an error outside the per-event work is thrown, so the cron run is recorded as failed", async () => {
    const h = harness(new Map());
    const broken = createPrismaClient("postgresql://nobody:x@127.0.0.1:1/none");
    await expect(checkOddsWatchlist({ ...h.deps, db: broken })).rejects.toThrow();
    await broken.$disconnect();
  });
});

describe("oddsAlertsEnabled", () => {
  it("follows oddsAlerts only; alerts (email) is ignored", () => {
    expect(oddsAlertsEnabled({ oddsAlerts: true })).toBe(true);
    const emailOff = { alerts: false, oddsAlerts: true };
    expect(oddsAlertsEnabled(emailOff)).toBe(true);
    expect(oddsAlertsEnabled({ oddsAlerts: false })).toBe(false);
  });
  it("a missing row or value counts as on", () => {
    expect(oddsAlertsEnabled(null)).toBe(true);
    expect(oddsAlertsEnabled(undefined)).toBe(true);
    expect(oddsAlertsEnabled({})).toBe(true);
    expect(oddsAlertsEnabled({ oddsAlerts: null })).toBe(true);
  });
});

describe("oddsEmailsEnabled", () => {
  it("needs oddsAlerts and alerts (email) not to be false", () => {
    expect(oddsEmailsEnabled({ alerts: true, oddsAlerts: true })).toBe(true);
    expect(oddsEmailsEnabled({ alerts: false, oddsAlerts: true })).toBe(false);
    expect(oddsEmailsEnabled({ alerts: true, oddsAlerts: false })).toBe(false);
  });
  it("a missing row or value counts as on", () => {
    expect(oddsEmailsEnabled(null)).toBe(true);
    expect(oddsEmailsEnabled({})).toBe(true);
    expect(oddsEmailsEnabled({ alerts: null, oddsAlerts: null })).toBe(true);
  });
});

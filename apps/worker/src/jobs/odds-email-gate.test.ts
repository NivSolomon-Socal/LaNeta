import { randomUUID } from "node:crypto";
import { createRedisClient, type RedisClient } from "@laneta/redis";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createOddsEmailGate, DEFAULT_EMAIL_MIN_INTERVAL_MS, memoryGateStore, mergeMovements, PENDING_KEEP_MS, redisGateStore, significantMovements, type GateStore } from "./odds-email-gate";
import type { OddsMovement } from "@laneta/core/odds-watchlist";

const mv = (over: Partial<OddsMovement> = {}): OddsMovement => ({
  eventId: "e1",
  selectionName: "Home",
  eventName: "América v Chivas",
  previousOdds: 2,
  currentOdds: 2.4,
  change: 0.4,
  changePercent: 20,
  targetOdds: null,
  targetHit: false,
  ...over,
});
const HOUR = 60 * 60 * 1000;

describe("mergeMovements", () => {
  it("leaves separate moves as they are, older first", () => {
    const a = mv();
    const b = mv({ eventId: "e2", selectionName: "Away", previousOdds: 3, currentOdds: 2.5, change: -0.5, changePercent: -16.7 });
    const c = mv({ selectionName: "Draw", previousOdds: 3.3, currentOdds: 3.6, change: 0.3, changePercent: 9.1 });
    expect(mergeMovements([a], [b, c])).toEqual([a, b, c]);
  });

  it("several moves of one selection become one: the oldest 'before' and the newest 'now'", () => {
    const merged = mergeMovements([mv()], [mv({ previousOdds: 2.4, currentOdds: 2.8, change: 0.4, changePercent: 16.7 })]);
    expect(merged).toEqual([mv({ previousOdds: 2, currentOdds: 2.8, change: 0.8, changePercent: 40 })]);
  });

  it("the same selection name in another event is another selection", () => {
    expect(mergeMovements([mv({ eventId: "e1" })], [mv({ eventId: "e2" })])).toHaveLength(2);
  });

  it("a price that went up and came back nets out small, and is kept as the baseline", () => {
    const merged = mergeMovements([mv()], [mv({ previousOdds: 2.4, currentOdds: 2.05, change: -0.35, changePercent: -14.6 })]);
    expect(merged).toEqual([expect.objectContaining({ previousOdds: 2, currentOdds: 2.05, change: 0.05, changePercent: 2.5 })]);
    expect(significantMovements(merged)).toEqual([]); // not worth an email
  });

  it("…unless it reached the user's target on the way", () => {
    const hit = mv({ targetOdds: 2.3, targetHit: true });
    const merged = mergeMovements([hit], [mv({ previousOdds: 2.4, currentOdds: 2.05, change: -0.35, changePercent: -14.6, targetOdds: 2.3 })]);
    expect(merged).toEqual([expect.objectContaining({ previousOdds: 2, currentOdds: 2.05, targetHit: true, targetOdds: 2.3 })]);
    expect(significantMovements(merged)).toHaveLength(1);
  });

  it("keeps the latest event name and target", () => {
    const merged = mergeMovements([mv({ eventName: "old", targetOdds: 2.1 })], [mv({ eventName: "new", targetOdds: 2.2, previousOdds: 2.4, currentOdds: 3, change: 0.6, changePercent: 25 })]);
    expect(merged[0]).toMatchObject({ eventName: "new", targetOdds: 2.2 });
  });

  it("nothing in, nothing out", () => {
    expect(mergeMovements([], [])).toEqual([]);
  });
});

describe("the gate (in-process store)", () => {
  const setup = (minIntervalMs?: number) => {
    const store = memoryGateStore();
    return { store, gate: createOddsEmailGate(store, { minIntervalMs }) };
  };

  it("the default is 3 hours", () => {
    expect(DEFAULT_EMAIL_MIN_INTERVAL_MS).toBe(3 * HOUR);
  });

  it("the first moves go out; a user emailed less than the interval ago is held back; later the kept and the new moves go together", async () => {
    const { store, gate } = setup();
    expect(await gate.admit("u1", [mv()])).toEqual([mv()]);

    const second = mv({ previousOdds: 2.4, currentOdds: 2.8, change: 0.4, changePercent: 16.7 });
    expect(await gate.admit("u1", [second])).toBeNull();
    store.advance(3 * HOUR - 1);
    const third = mv({ previousOdds: 2.8, currentOdds: 3.2, change: 0.4, changePercent: 14.3 });
    expect(await gate.admit("u1", [third])).toBeNull();

    store.advance(2);
    const fourth = mv({ previousOdds: 3.2, currentOdds: 3.6, change: 0.4, changePercent: 12.5 });
    expect(await gate.admit("u1", [fourth])).toEqual([expect.objectContaining({ previousOdds: 2.4, currentOdds: 3.6 })]);
    // Sent: nothing is kept any more.
    store.advance(3 * HOUR + 1);
    expect(await gate.admit("u1", [mv({ eventId: "other" })])).toEqual([mv({ eventId: "other" })]);
  });

  it("users are limited separately", async () => {
    const { gate } = setup();
    expect(await gate.admit("u1", [mv()])).not.toBeNull();
    expect(await gate.admit("u2", [mv()])).not.toBeNull();
    expect(await gate.admit("u1", [mv()])).toBeNull();
  });

  it("a custom interval", async () => {
    const { store, gate } = setup(HOUR);
    await gate.admit("u1", [mv()]);
    store.advance(HOUR - 1);
    expect(await gate.admit("u1", [mv()])).toBeNull();
    store.advance(2);
    expect(await gate.admit("u1", [mv()])).not.toBeNull();
  });

  it("moves that net out small give [], keep the user's last price as the baseline, and don't use up the interval", async () => {
    const { store, gate } = setup();
    await gate.admit("u1", [mv()]); // emailed: ... -> 2.40
    await gate.admit("u1", [mv({ previousOdds: 2.4, currentOdds: 2.8, change: 0.4, changePercent: 16.7 })]); // held
    // Back to 2.41 while still waiting: nothing worth an email, whether or not the wait is over.
    expect(await gate.admit("u1", [mv({ previousOdds: 2.8, currentOdds: 2.41, change: -0.39, changePercent: -13.9 })])).toEqual([]);

    store.advance(3 * HOUR);
    // A later move is measured from the price in the last email (2.40), not from 2.41.
    expect(await gate.admit("u1", [mv({ previousOdds: 2.41, currentOdds: 2.2, change: -0.21, changePercent: -8.7 })])).toEqual([expect.objectContaining({ previousOdds: 2.4, currentOdds: 2.2 })]);
  });

  it("a user with only small net moves isn't marked as emailed", async () => {
    const { gate } = setup();
    expect(await gate.admit("u1", [mv({ currentOdds: 2.05, change: 0.05, changePercent: 2.5 })])).toEqual([]);
    expect(await gate.admit("u1", [mv({ eventId: "e9" })])).toEqual([mv({ eventId: "e9" })]); // free at once
  });

  it("release: the email couldn't be queued, so the user isn't marked as emailed and the moves are kept", async () => {
    const { gate } = setup();
    const first = [mv()];
    expect(await gate.admit("u1", first)).toEqual(first);
    await gate.release("u1", first);

    const next = mv({ previousOdds: 2.4, currentOdds: 2.9, change: 0.5, changePercent: 20.8 });
    expect(await gate.admit("u1", [next])).toEqual([expect.objectContaining({ previousOdds: 2, currentOdds: 2.9 })]);
  });

  it("kept moves are forgotten after a day", async () => {
    const { store, gate } = setup();
    await gate.admit("u1", [mv()]);
    await gate.admit("u1", [mv({ eventId: "old", previousOdds: 5, currentOdds: 6, change: 1, changePercent: 20 })]); // held
    store.advance(PENDING_KEEP_MS + 1);
    expect(await gate.admit("u1", [mv({ eventId: "new" })])).toEqual([mv({ eventId: "new" })]);
  });
});

// The same against a real Redis (the test one, database 15): set TEST_REDIS_URL, skipped without it.
const url = process.env.TEST_REDIS_URL;
const redisSuite = url ? describe : describe.skip;

redisSuite("the Redis store", () => {
  let redis: RedisClient;
  const users: string[] = [];
  const user = () => {
    const id = `test-${randomUUID()}`;
    users.push(id);
    return id;
  };
  beforeAll(() => {
    redis = createRedisClient(url as string);
  });
  afterEach(async () => {
    for (const id of users.splice(0)) await redis.del(`odds-watchlist:email-sent:${id}`, `odds-watchlist:pending:${id}`);
  });
  afterAll(() => redis.disconnect());

  it("claim: the first caller gets it, the next doesn't, until it expires or is released", async () => {
    const store: GateStore = redisGateStore(redis);
    const id = user();
    expect(await store.claim(id, 150)).toBe(true);
    expect(await store.claim(id, 150)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await store.claim(id, 10_000)).toBe(true);
    await store.unclaim(id);
    expect(await store.claim(id, 10_000)).toBe(true);
  });

  it("the kept moves round-trip, expire, and are cleared", async () => {
    const store = redisGateStore(redis);
    const id = user();
    expect(await store.getPending(id)).toEqual([]);
    await store.setPending(id, [mv(), mv({ selectionName: "Away" })], 10_000);
    expect(await store.getPending(id)).toEqual([mv(), mv({ selectionName: "Away" })]);
    await store.clearPending(id);
    expect(await store.getPending(id)).toEqual([]);

    await store.setPending(id, [mv()], 100);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await store.getPending(id)).toEqual([]);
  });

  it("malformed kept moves are dropped", async () => {
    const store = redisGateStore(redis);
    const id = user();
    await redis.set(`odds-watchlist:pending:${id}`, "not json");
    expect(await store.getPending(id)).toEqual([]);
    await redis.set(`odds-watchlist:pending:${id}`, JSON.stringify([mv(), { eventId: 5 }, null, "x", { ...mv(), currentOdds: "2.4" }]));
    expect(await store.getPending(id)).toEqual([mv()]);
  });

  it("the whole gate on Redis: held back, then combined; two gates (two workers) share the limit", async () => {
    const [one, two] = [createOddsEmailGate(redisGateStore(redis), { minIntervalMs: 200 }), createOddsEmailGate(redisGateStore(redis), { minIntervalMs: 200 })];
    const id = user();
    expect(await one.admit(id, [mv()])).toEqual([mv()]);
    const second = mv({ previousOdds: 2.4, currentOdds: 2.8, change: 0.4, changePercent: 16.7 });
    expect(await two.admit(id, [second])).toBeNull(); // another worker sees the same limit
    await new Promise((resolve) => setTimeout(resolve, 300));
    const third = mv({ previousOdds: 2.8, currentOdds: 3.3, change: 0.5, changePercent: 17.9 });
    expect(await two.admit(id, [third])).toEqual([expect.objectContaining({ previousOdds: 2.4, currentOdds: 3.3 })]);
  });
});

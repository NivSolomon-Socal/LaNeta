import { describe, expect, it, vi } from "vitest";
import {
  FEED_CACHE_TTL_SECONDS,
  feedCacheKey,
  filterMarkets,
  TOP_EVENTS_CACHE_TTL_SECONDS,
  topEventsCacheKey,
  withSportsCache,
  type SportsCacheStore,
} from "./cache";
import { SportsError } from "./errors";
import type { SportsBody, SportsFeed, SportsProvider } from "./provider";

/** A JSON store with expiry on a fake clock (behaves like MemoryCache from @laneta/redis). */
class TestStore implements SportsCacheStore {
  now = 0;
  readonly entries = new Map<string, { json: string; expiresAt: number }>();
  readonly writes: { key: string; ttl: number }[] = [];

  private live(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= this.now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }
  async getJson<T>(key: string) {
    const entry = this.live(key);
    return entry ? (JSON.parse(entry.json) as T) : null;
  }
  async setJson(key: string, value: unknown, ttl: number) {
    this.writes.push({ key, ttl });
    this.entries.set(key, { json: JSON.stringify(value), expiresAt: this.now + ttl * 1000 });
    return true;
  }
  async ttl(key: string) {
    const entry = this.live(key);
    return entry ? Math.ceil((entry.expiresAt - this.now) / 1000) : -2;
  }
  tick(seconds: number) {
    this.now += seconds * 1000;
  }
}

const body = (data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): SportsBody => ({ success: true, data, ...extra });
const MARKETS = body({
  event: {
    id: "1",
    name: "A vs B",
    markets: [
      { id: "m1", name: "Match Result", selections: [] },
      { id: "m2", name: "Total Goals Over/Under", selections: [] },
      { id: "m3", name: "Both Teams To Score", selections: [] },
    ],
  },
});

type FeedMocks = { [K in keyof SportsFeed]: ReturnType<typeof vi.fn> };
function setup(options: { feed?: boolean; vendor?: string; store?: TestStore } = {}) {
  const store = options.store ?? new TestStore();
  const answer = (name: string) => vi.fn(async (..._args: unknown[]) => body({ from: name }, { cache: { cached: true, ttl: 42, ttlMinutes: 0, ttlSeconds: 42 } }));
  const feed: FeedMocks = {
    sports: answer("sports"),
    eventsForSport: answer("eventsForSport"),
    eventsForLeague: answer("eventsForLeague"),
    marketTypes: answer("marketTypes"),
    matchMarkets: answer("matchMarkets"),
    eventOdds: answer("eventOdds"),
  };
  const inner = {
    topEvents: vi.fn(async (..._args: unknown[]) => body({ events: [] }, { hotGames: [], cache: { cached: false, ttl: 3600 } })),
    eventMarkets: vi.fn(async (..._args: unknown[]) => structuredClone(MARKETS)),
    ...(options.feed !== false && { feed }),
  };
  const provider = withSportsCache(inner as unknown as SportsProvider, { vendor: options.vendor ?? "vendor-a", store });
  return { store, inner, feed, provider };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("cached feed calls (180 s, laneta-server's `cache` field)", () => {
  it.each<[string, (p: SportsProvider) => Promise<SportsBody>, keyof SportsFeed]>([
    ["events for a sport", (p) => p.feed!.eventsForSport("FOOT"), "eventsForSport"],
    ["events for a league", (p) => p.feed!.eventsForLeague("FOOT", "19157"), "eventsForLeague"],
    ["event odds", (p) => p.feed!.eventOdds("26301", "MRES"), "eventOdds"],
  ])("%s: a miss calls the provider; the next call is a hit with the time left", async (_name, call, method) => {
    const { store, feed, provider } = setup();

    const first = await call(provider);
    expect(first).toEqual({ success: true, data: { from: method }, cache: { cached: false, ttl: 180, ttlMinutes: 3, ttlSeconds: 0 } });
    await flush();
    expect(store.writes).toEqual([{ key: expect.stringMatching(/^sports:vendor-a:/), ttl: FEED_CACHE_TTL_SECONDS }]);

    store.tick(95);
    const second = await call(provider);
    expect(second).toEqual({ success: true, data: { from: method }, cache: { cached: true, ttl: 85, ttlMinutes: 1, ttlSeconds: 25 } });
    expect(feed[method]).toHaveBeenCalledTimes(1);
  });

  it("the upstream `cache` field is not stored (ours replaces it)", async () => {
    const { store, provider } = setup();
    await provider.feed!.eventsForSport("FOOT");
    await flush();
    const [stored] = [...store.entries.values()];
    expect(JSON.parse(stored!.json)).toEqual({ success: true, data: { from: "eventsForSport" } });
  });

  it("expires after 180 s, then calls the provider again", async () => {
    const { store, feed, provider } = setup();
    await provider.feed!.eventsForSport("FOOT");
    await flush();
    store.tick(179);
    expect((await provider.feed!.eventsForSport("FOOT")).cache).toMatchObject({ cached: true, ttl: 1 });
    store.tick(1);
    expect((await provider.feed!.eventsForSport("FOOT")).cache).toMatchObject({ cached: false, ttl: 180 });
    expect(feed.eventsForSport).toHaveBeenCalledTimes(2);
  });

  it("different params use different keys", async () => {
    const { feed, provider } = setup();
    await provider.feed!.eventsForSport("FOOT");
    await provider.feed!.eventsForSport("BASK");
    await provider.feed!.eventsForLeague("FOOT", "1");
    await provider.feed!.eventsForLeague("FOOT", "2");
    await provider.feed!.eventOdds("1", "MRES");
    await provider.feed!.eventOdds("1", "H2HT");
    await flush();
    expect(feed.eventsForSport).toHaveBeenCalledTimes(2);
    expect(feed.eventsForLeague).toHaveBeenCalledTimes(2);
    expect(feed.eventOdds).toHaveBeenCalledTimes(2);
  });

  it("vendors don't share entries", async () => {
    const store = new TestStore();
    const a = setup({ store, vendor: "vendor-a" });
    const b = setup({ store, vendor: "vendor-b" });
    await a.provider.feed!.eventsForSport("FOOT");
    await flush();
    await b.provider.feed!.eventsForSport("FOOT");
    expect(b.feed.eventsForSport).toHaveBeenCalledTimes(1);
  });
});

describe("not cached, as in laneta-server: sports list, market types, match markets", () => {
  it.each<[string, (p: SportsProvider) => Promise<SportsBody>, keyof SportsFeed, unknown[]]>([
    ["sports list", (p) => p.feed!.sports(), "sports", []],
    ["market types", (p) => p.feed!.marketTypes("FOOT"), "marketTypes", ["FOOT"]],
    ["match markets", (p) => p.feed!.matchMarkets("FOOT", "MRES"), "matchMarkets", ["FOOT", "MRES"]],
  ])("%s: every call goes to the provider, its answer unchanged", async (_name, call, method, args) => {
    const { store, feed, provider } = setup();
    const answer = await call(provider);
    await call(provider);
    await flush();
    expect(feed[method]).toHaveBeenCalledTimes(2);
    expect(feed[method]).toHaveBeenCalledWith(...args);
    expect(answer.cache).toEqual({ cached: true, ttl: 42, ttlMinutes: 0, ttlSeconds: 42 });
    expect(store.writes).toEqual([]);
  });

  it("a provider without a raw feed stays without one", () => {
    expect(setup({ feed: false }).provider.feed).toBeUndefined();
  });
});

describe("event markets: cached without the search, filtered on every answer", () => {
  const names = (b: SportsBody) => ((b.data as { event: { markets: { name: string }[] } }).event.markets).map((m) => m.name);

  it("one upstream call (without search) serves every search", async () => {
    const { inner, provider } = setup();
    expect(names(await provider.eventMarkets("1", "total"))).toEqual(["Total Goals Over/Under"]);
    await flush();
    expect(names(await provider.eventMarkets("1", "TEAMS"))).toEqual(["Both Teams To Score"]);
    expect(names(await provider.eventMarkets("1"))).toHaveLength(3);
    expect(inner.eventMarkets).toHaveBeenCalledTimes(1);
    expect(inner.eventMarkets).toHaveBeenCalledWith("1");
  });

  it("carries the `cache` field (miss, then hit)", async () => {
    const { store, provider } = setup();
    expect((await provider.eventMarkets("1", "result")).cache).toEqual({ cached: false, ttl: 180, ttlMinutes: 3, ttlSeconds: 0 });
    await flush();
    store.tick(10);
    expect((await provider.eventMarkets("1")).cache).toEqual({ cached: true, ttl: 170, ttlMinutes: 2, ttlSeconds: 50 });
  });

  it("filtering never changes the cached answer", async () => {
    const { provider } = setup();
    await provider.eventMarkets("1", "result");
    await flush();
    await provider.eventMarkets("1", "goals");
    expect(names(await provider.eventMarkets("1"))).toHaveLength(3);
  });
});

describe("filterMarkets (laneta-server's search rule)", () => {
  const names = (b: SportsBody) => ((b.data as { event: { markets: { name: string }[] } }).event.markets).map((m) => m.name);

  it.each<[string | undefined, string[]]>([
    [undefined, ["Match Result", "Total Goals Over/Under", "Both Teams To Score"]],
    ["", ["Match Result", "Total Goals Over/Under", "Both Teams To Score"]],
    ["t", ["Match Result", "Total Goals Over/Under", "Both Teams To Score"]], // 1 character: no filter
    ["  to ", ["Total Goals Over/Under", "Both Teams To Score"]], // trimmed, case-insensitive
    ["RESULT", ["Match Result"]],
    ["corners", []],
  ])("search %j", (search, expected) => {
    expect(names(filterMarkets(MARKETS, search))).toEqual(expected);
  });

  it("leaves bodies without a market list alone", () => {
    const odd = body({ event: { markets: "none" } });
    expect(filterMarkets(odd, "total")).toBe(odd);
    expect(filterMarkets(body(), "total")).toEqual(body());
  });

  it("a market without a name never matches", () => {
    const b = body({ event: { markets: [{ id: "x" }, { name: "Total" }] } });
    expect(filterMarkets(b, "total").data).toEqual({ event: { markets: [{ name: "Total" }] } });
  });
});

describe("top events: the whole answer for 900 s, returned as stored", () => {
  it("a miss calls the provider; a hit returns the stored body unchanged", async () => {
    const { store, inner, provider } = setup();
    const first = await provider.topEvents({ days: "3", odds: "true" });
    await flush();
    expect(store.writes).toEqual([{ key: "top-events-response:vendor-a:days:3:odds:true:ai:true:tz:default", ttl: TOP_EVENTS_CACHE_TTL_SECONDS }]);
    store.tick(899);
    expect(await provider.topEvents({ days: "3", odds: "true" })).toEqual(first);
    expect(first.cache).toEqual({ cached: false, ttl: 3600 });
    expect(inner.topEvents).toHaveBeenCalledTimes(1);
    store.tick(1);
    await provider.topEvents({ days: "3", odds: "true" });
    expect(inner.topEvents).toHaveBeenCalledTimes(2);
  });

  it("passes the options on", async () => {
    const { inner, provider } = setup();
    await provider.topEvents({ days: "2", timezone: "America/Mexico_City", odds: "false", ai: "false" });
    expect(inner.topEvents).toHaveBeenCalledWith({ days: "2", timezone: "America/Mexico_City", odds: "false", ai: "false" });
  });

  it("no options shares the key of laneta-server's defaults (7 days, odds and ai on)", async () => {
    const { inner, provider } = setup();
    await provider.topEvents();
    await flush();
    await provider.topEvents({ days: "7", odds: "true", ai: "true" });
    expect(inner.topEvents).toHaveBeenCalledTimes(1);
  });

  it("an answer without hot games (ai=false) is never served to a request that wants them", async () => {
    const { store, inner, provider } = setup();
    inner.topEvents
      .mockResolvedValueOnce({ success: true, hotGames: [], hotGamesCount: 0 })
      .mockResolvedValueOnce({ success: true, hotGames: [{ id: "1", name: "A v B" }], hotGamesCount: 1 });
    // What the worker's hot-game alerts ask for, after someone asked for the same without ai.
    await provider.topEvents({ days: "7", odds: "false", ai: "false" });
    await flush();
    const withAi = await provider.topEvents({ days: "7", odds: "false" });
    await flush();
    expect(inner.topEvents).toHaveBeenCalledTimes(2);
    expect(withAi).toMatchObject({ hotGamesCount: 1 });
    expect(store.writes.map((w) => w.key)).toEqual([
      "top-events-response:vendor-a:days:7:odds:false:ai:false:tz:default",
      "top-events-response:vendor-a:days:7:odds:false:ai:true:tz:default",
    ]);
  });
});

describe("top events: one provider call per key at a time", () => {
  /** A provider whose topEvents answers when told to, so requests can pile up behind it. */
  function slow() {
    const { store, inner, provider } = setup();
    const pending: { resolve: (b: SportsBody) => void; reject: (e: unknown) => void }[] = [];
    inner.topEvents.mockImplementation(() => new Promise<SportsBody>((resolve, reject) => pending.push({ resolve, reject })));
    return { store, inner, provider, pending };
  }

  it("requests that arrive during a rebuild wait for it: one call, the same answer for all", async () => {
    const { store, inner, provider, pending } = slow();
    const calls = [provider.topEvents({ days: "7" }), provider.topEvents({ days: "7" }), provider.topEvents({ days: "7" })];
    await flush();
    expect(inner.topEvents).toHaveBeenCalledTimes(1);
    const answer = body({ events: [1] }, { hotGames: [] });
    pending[0]!.resolve(answer);
    expect(await Promise.all(calls)).toEqual([answer, answer, answer]);
    await flush();
    expect(store.writes).toHaveLength(1); // written once, not once per waiter
  });

  it("the answer is served from the cache afterwards, with no further call", async () => {
    const { inner, provider, pending } = slow();
    const first = provider.topEvents();
    await flush();
    pending[0]!.resolve(body({}, { hotGames: [] }));
    await first;
    await flush();
    await provider.topEvents();
    expect(inner.topEvents).toHaveBeenCalledTimes(1);
  });

  it("a request that arrives once the entry has expired starts one new call", async () => {
    const { store, inner, provider, pending } = slow();
    const first = provider.topEvents();
    await flush();
    pending[0]!.resolve(body({}, { hotGames: [] }));
    await first;
    await flush();
    store.tick(TOP_EVENTS_CACHE_TTL_SECONDS);
    const again = [provider.topEvents(), provider.topEvents()];
    await flush();
    expect(inner.topEvents).toHaveBeenCalledTimes(2);
    pending[1]!.resolve(body({}, { hotGames: [] }));
    await Promise.all(again);
  });

  it("a failure reaches every waiter, is not cached, and the next request tries again", async () => {
    const { store, inner, provider, pending } = slow();
    const calls = [provider.topEvents(), provider.topEvents()].map((c) => c.then(() => "ok", (e: SportsError) => e.status));
    await flush();
    pending[0]!.reject(new SportsError(503, "busy"));
    expect(await Promise.all(calls)).toEqual([503, 503]);
    await flush();
    expect(store.writes).toEqual([]);
    const retry = provider.topEvents();
    await flush();
    expect(inner.topEvents).toHaveBeenCalledTimes(2);
    pending[1]!.resolve(body({}, { hotGames: [] }));
    await retry;
  });

  it("different keys don't wait for each other", async () => {
    const { inner, provider, pending } = slow();
    const a = provider.topEvents({ days: "3" });
    const b = provider.topEvents({ days: "5" });
    await flush();
    expect(inner.topEvents).toHaveBeenCalledTimes(2);
    pending.forEach((p) => p.resolve(body({}, { hotGames: [] })));
    await Promise.all([a, b]);
  });

  it("another spelling of the same time zone waits for the same call", async () => {
    const { inner, provider, pending } = slow();
    const calls = [
      provider.topEvents({ timezone: "America/Mexico_City" }),
      provider.topEvents({ timezone: "america/mexico_city" }),
      provider.topEvents({ timezone: "AMERICA/MEXICO_CITY" }),
    ];
    await flush();
    expect(inner.topEvents).toHaveBeenCalledTimes(1);
    pending[0]!.resolve(body({}, { hotGames: [] }));
    await Promise.all(calls);
  });
});

describe("topEventsCacheKey", () => {
  it("every spelling of a time zone is one key", () => {
    const key = topEventsCacheKey("v", { timezone: "America/Mexico_City" });
    expect(key).toBe("top-events-response:v:days:7:odds:true:ai:true:tz:America/Mexico_City");
    for (const spelling of ["america/mexico_city", "AMERICA/MEXICO_CITY", "America/MEXICO_city"]) {
      expect(topEventsCacheKey("v", { timezone: spelling })).toBe(key);
    }
    expect(topEventsCacheKey("v", { timezone: "utc" })).toBe(topEventsCacheKey("v", { timezone: "UTC" }));
  });

  it.each<[Parameters<typeof topEventsCacheKey>[1], string]>([
    [{}, "top-events-response:v:days:7:odds:true:ai:true:tz:default"],
    [{ days: "1", odds: "false" }, "top-events-response:v:days:1:odds:false:ai:true:tz:default"],
    [{ odds: "anything" }, "top-events-response:v:days:7:odds:true:ai:true:tz:default"],
    [{ timezone: "Europe/Madrid" }, "top-events-response:v:days:7:odds:true:ai:true:tz:Europe/Madrid"],
    [{ ai: "false" }, "top-events-response:v:days:7:odds:true:ai:false:tz:default"],
    [{ ai: "true" }, "top-events-response:v:days:7:odds:true:ai:true:tz:default"],
    [{ ai: "anything" }, "top-events-response:v:days:7:odds:true:ai:true:tz:default"],
  ])("%j", (options, key) => {
    expect(topEventsCacheKey("v", options)).toBe(key);
  });
});

describe("feedCacheKey", () => {
  it("is laneta-server's shape: prefix, operation, base64 of the sorted params", () => {
    const key = feedCacheKey("vendor-a", "events-for-league", { sportCode: "FOOT", leagueId: "19157" });
    const [prefix, vendor, operation, hash] = key.split(":");
    expect([prefix, vendor, operation]).toEqual(["sports", "vendor-a", "events-for-league"]);
    expect(JSON.parse(Buffer.from(hash!, "base64").toString())).toEqual({ leagueId: "19157", sportCode: "FOOT" });
    expect(feedCacheKey("vendor-a", "events-for-league", { leagueId: "19157", sportCode: "FOOT" })).toBe(key);
  });
});

describe("errors and a failing store", () => {
  it("errors are passed on and never cached", async () => {
    const { store, feed, inner, provider } = setup();
    feed.eventsForSport.mockRejectedValueOnce(new SportsError(404, "Sport not found"));
    inner.topEvents.mockRejectedValueOnce(new SportsError(503, "busy"));
    await expect(provider.feed!.eventsForSport("ZZZZ")).rejects.toMatchObject({ status: 404 });
    await expect(provider.topEvents()).rejects.toMatchObject({ status: 503 });
    await flush();
    expect(store.writes).toEqual([]);
    await provider.feed!.eventsForSport("ZZZZ");
    expect(feed.eventsForSport).toHaveBeenCalledTimes(2);
  });

  it("a store that misses on reads and fails to write: every call reaches the provider, the answer still comes back", async () => {
    const store = new TestStore();
    vi.spyOn(store, "setJson").mockResolvedValue(false);
    const { feed, provider } = setup({ store });
    await provider.feed!.eventsForSport("FOOT");
    await flush();
    const second = await provider.feed!.eventsForSport("FOOT");
    expect(feed.eventsForSport).toHaveBeenCalledTimes(2);
    expect(second.cache).toEqual({ cached: false, ttl: 180, ttlMinutes: 3, ttlSeconds: 0 });
  });

  it("a write that throws is logged, never thrown at the caller", async () => {
    const store = new TestStore();
    vi.spyOn(store, "setJson").mockRejectedValue(new Error("down"));
    const onError = vi.fn();
    const provider = withSportsCache({ topEvents: async () => body(), eventMarkets: async () => body() }, { vendor: "v", store, onError });
    await expect(provider.topEvents()).resolves.toEqual(body());
    await flush();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("top-events-response:v:"), expect.any(Error));
  });

  it("the answer doesn't wait for the write", async () => {
    const store = new TestStore();
    vi.spyOn(store, "setJson").mockReturnValue(new Promise(() => {}));
    const { provider } = setup({ store });
    await expect(provider.feed!.eventsForSport("FOOT")).resolves.toMatchObject({ cache: { cached: false } });
  });
});

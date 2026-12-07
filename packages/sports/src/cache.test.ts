import { describe, expect, it, vi } from "vitest";
import { SPORTS_CACHE_TTL, sportsCacheKey, withSportsCache, type SportsCache, type SportsOperation } from "./cache";
import { SportsError } from "./errors";
import type { SportsBody, SportsFeed, SportsProvider } from "./provider";
import { sportsServiceCacheable } from "./sports-service/provider";

/** In-memory cache that records the TTL of every write (same contract as @laneta/redis's MemoryCache). */
function fakeCache() {
  const entries = new Map<string, { json: string; ttl: number }>();
  const cache: SportsCache & { entries: typeof entries } = {
    entries,
    getJson: vi.fn(async (key: string) => {
      const entry = entries.get(key);
      return entry ? JSON.parse(entry.json) : null;
    }) as SportsCache["getJson"],
    setJson: vi.fn(async (key: string, value: unknown, ttl: number) => {
      entries.set(key, { json: JSON.stringify(value), ttl });
      return true;
    }),
  };
  return cache;
}

const body = (n: number): SportsBody => ({ success: true, data: { n } });

function stubProvider() {
  let n = 0;
  const next = () => vi.fn(async (..._args: unknown[]) => body(++n));
  const feed = {
    sports: next(),
    eventsForSport: next(),
    eventsForLeague: next(),
    marketTypes: next(),
    matchMarkets: next(),
    eventOdds: next(),
  };
  return { topEvents: next(), eventMarkets: next(), feed };
}

function setup(options: { vendor?: string; cache?: SportsCache; cacheable?: (op: SportsOperation, b: SportsBody) => boolean } = {}) {
  const upstream = stubProvider();
  const cache = options.cache ?? fakeCache();
  const onError = vi.fn();
  const provider = withSportsCache(upstream as unknown as SportsProvider, {
    vendor: options.vendor ?? "vendor-a",
    cache,
    cacheable: options.cacheable,
    onError,
  });
  return { upstream, cache, provider, feed: provider.feed!, onError };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("sportsCacheKey", () => {
  it("names the vendor and operation, with a stable hash of the parameters", () => {
    const key = sportsCacheKey("vendor-a", "matchMarkets", { sportCode: "FOOT", marketType: "MRES" });
    expect(key).toMatch(/^sports:vendor-a:matchMarkets:[0-9a-f]{32}$/);
    expect(sportsCacheKey("vendor-a", "matchMarkets", { marketType: "MRES", sportCode: "FOOT" })).toBe(key);
    expect(sportsCacheKey("vendor-a", "matchMarkets", { sportCode: "FOOT", marketType: "MRES", x: undefined })).toBe(key);
  });

  it("top events use their own prefix", () => {
    expect(sportsCacheKey("vendor-b", "topEvents", { days: "3" })).toMatch(/^top-events:vendor-b:[0-9a-f]{32}$/);
  });

  it.each<[string, Record<string, string>, Record<string, string>]>([
    ["different values", { sportCode: "FOOT" }, { sportCode: "BASK" }],
    ["case matters (foot is not FOOT)", { sportCode: "FOOT" }, { sportCode: "foot" }],
    ["values aren't confused across names", { a: "1", b: "2" }, { a: "2", b: "1" }],
    ["a value with separators", { a: "1:b=2" }, { a: "1", b: "2" }],
  ])("%s give different keys", (_name, x, y) => {
    expect(sportsCacheKey("v", "eventsForSport", x)).not.toBe(sportsCacheKey("v", "eventsForSport", y));
  });
});

describe("withSportsCache", () => {
  type Case = [SportsOperation, (p: SportsProvider) => Promise<SportsBody>, (p: SportsProvider) => Promise<SportsBody>, number];
  // [operation, a call, the same operation with a different parameter, TTL]
  const cases: Case[] = [
    ["sports", (p) => p.feed!.sports(), (p) => p.feed!.sports(), SPORTS_CACHE_TTL.feed],
    ["eventsForSport", (p) => p.feed!.eventsForSport("FOOT"), (p) => p.feed!.eventsForSport("BASK"), 180],
    ["eventsForLeague", (p) => p.feed!.eventsForLeague("FOOT", "1"), (p) => p.feed!.eventsForLeague("FOOT", "2"), 180],
    ["marketTypes", (p) => p.feed!.marketTypes("FOOT"), (p) => p.feed!.marketTypes("BASK"), 180],
    ["matchMarkets", (p) => p.feed!.matchMarkets("FOOT", "MRES"), (p) => p.feed!.matchMarkets("FOOT", "HCTG"), 180],
    ["eventOdds", (p) => p.feed!.eventOdds("1", "MRES"), (p) => p.feed!.eventOdds("1", "HCTG"), 180],
    ["eventMarkets", (p) => p.eventMarkets("1"), (p) => p.eventMarkets("1", "total"), 180],
    ["topEvents", (p) => p.topEvents({ days: "3", ai: "true" }), (p) => p.topEvents({ days: "3", ai: "false" }), SPORTS_CACHE_TTL.topEvents],
  ];

  it("TTLs are laneta-server's: 180 s for feed reads, 900 s for the top-events answer", () => {
    expect(SPORTS_CACHE_TTL).toEqual({ feed: 180, topEvents: 900 });
  });

  it.each(cases)("%s: the second identical call is served from the cache, with its TTL", async (operation, call, _other, ttl) => {
    const { upstream, cache, provider } = setup();
    const first = await call(provider);
    const second = await call(provider);
    expect(second).toEqual(first);
    const mock = operation in upstream.feed ? upstream.feed[operation as keyof SportsFeed] : upstream[operation as "topEvents" | "eventMarkets"];
    expect(mock).toHaveBeenCalledTimes(1);
    expect(cache.setJson).toHaveBeenCalledTimes(1);
    const [key, , storedTtl] = vi.mocked(cache.setJson).mock.calls[0]!;
    expect(storedTtl).toBe(ttl);
    expect(key.startsWith(operation === "topEvents" ? "top-events:vendor-a:" : `sports:vendor-a:${operation}:`)).toBe(true);
  });

  it.each(cases.filter(([op]) => op !== "sports"))("%s: a different parameter misses", async (_op, call, other) => {
    const { provider } = setup();
    const a = await call(provider);
    const b = await other(provider);
    expect(b).not.toEqual(a);
  });

  it("passes the arguments through", async () => {
    const { upstream, provider } = setup();
    await provider.feed!.matchMarkets("FOOT", "MRES");
    await provider.eventMarkets("9", "total");
    await provider.topEvents({ days: "2", timezone: "Europe/Bucharest" });
    expect(upstream.feed.matchMarkets).toHaveBeenCalledWith("FOOT", "MRES");
    expect(upstream.eventMarkets).toHaveBeenCalledWith("9", "total");
    expect(upstream.topEvents).toHaveBeenCalledWith({ days: "2", timezone: "Europe/Bucharest" });
  });

  it("every top-events option is part of the key (timezone, odds too)", async () => {
    const { upstream, provider } = setup();
    await provider.topEvents({ days: "3" });
    await provider.topEvents({ days: "3", timezone: "America/Mexico_City" });
    await provider.topEvents({ days: "3", odds: "false" });
    await provider.topEvents({ days: "3" });
    expect(upstream.topEvents).toHaveBeenCalledTimes(3);
  });

  it("an empty search is the same as no search", async () => {
    const { upstream, provider } = setup();
    await provider.eventMarkets("1");
    await provider.eventMarkets("1", "");
    expect(upstream.eventMarkets).toHaveBeenCalledTimes(1);
  });

  it("vendors don't share entries, even on one cache", async () => {
    const cache = fakeCache();
    const a = setup({ vendor: "vendor-a", cache });
    const b = setup({ vendor: "vendor-b", cache });
    await a.provider.feed!.sports();
    await b.provider.feed!.sports();
    expect(a.upstream.feed.sports).toHaveBeenCalledTimes(1);
    expect(b.upstream.feed.sports).toHaveBeenCalledTimes(1);
    expect([...cache.entries.keys()].map((k) => k.split(":").slice(0, 3).join(":")).sort()).toEqual([
      "sports:vendor-a:sports",
      "sports:vendor-b:sports",
    ]);
  });

  it("errors (404 included) aren't cached: the next call asks again", async () => {
    const { upstream, cache, provider } = setup();
    upstream.feed.eventOdds.mockRejectedValueOnce(new SportsError(404, "Event not found"));
    await expect(provider.feed!.eventOdds("9", "MRES")).rejects.toMatchObject({ status: 404, message: "Event not found" });
    expect(cache.setJson).not.toHaveBeenCalled();
    expect(await provider.feed!.eventOdds("9", "MRES")).toEqual(body(1));
    expect(upstream.feed.eventOdds).toHaveBeenCalledTimes(2);
  });

  it("answers refused by `cacheable` are served but not stored", async () => {
    const { upstream, cache, provider } = setup({ cacheable: (op) => op !== "eventsForSport" });
    await provider.feed!.eventsForSport("FOOT");
    await provider.feed!.eventsForSport("FOOT");
    expect(upstream.feed.eventsForSport).toHaveBeenCalledTimes(2);
    expect(cache.setJson).not.toHaveBeenCalled();
  });

  it("a cached value that isn't a successful body is ignored", async () => {
    const cache = fakeCache();
    const key = sportsCacheKey("vendor-a", "sports");
    cache.entries.set(key, { json: JSON.stringify({ success: false }), ttl: 180 });
    const { upstream, provider } = setup({ cache });
    expect(await provider.feed!.sports()).toEqual(body(1));
    expect(upstream.feed.sports).toHaveBeenCalledTimes(1);
  });

  it("identical calls in flight share one upstream call", async () => {
    const { upstream, provider } = setup();
    const [a, b] = await Promise.all([provider.topEvents({ days: "1" }), provider.topEvents({ days: "1" })]);
    expect(a).toBe(b);
    expect(upstream.topEvents).toHaveBeenCalledTimes(1);
  });

  it("a failure in flight reaches every waiter, then the key is free again", async () => {
    const { upstream, provider } = setup();
    upstream.topEvents.mockRejectedValueOnce(new SportsError(503, "busy"));
    const results = await Promise.allSettled([provider.topEvents(), provider.topEvents()]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await provider.topEvents()).toEqual(body(1));
  });

  it("cache down (reads and writes reject): every call loads from the provider and succeeds", async () => {
    const broken: SportsCache = {
      getJson: async () => Promise.reject(new Error("ECONNREFUSED")),
      setJson: async () => Promise.reject(new Error("ECONNREFUSED")),
    };
    const { upstream, provider, onError } = setup({ cache: broken });
    expect(await provider.feed!.sports()).toEqual(body(1));
    expect(await provider.feed!.sports()).toEqual(body(2));
    await flush();
    expect(upstream.feed.sports).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/^get sports:vendor-a:/), expect.any(Error));
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/^set sports:vendor-a:/), expect.any(Error));
  });

  it("cache that throws synchronously: the call still succeeds", async () => {
    const throwing: SportsCache = {
      getJson: () => {
        throw new Error("boom");
      },
      setJson: () => {
        throw new Error("boom");
      },
    };
    const { provider } = setup({ cache: throwing });
    expect(await provider.eventMarkets("1")).toEqual(body(1));
  });

  it("like @laneta/redis's RedisCache when Redis is down (misses, writes return false)", async () => {
    const down: SportsCache = { getJson: async () => null, setJson: async () => false };
    const { upstream, provider } = setup({ cache: down });
    await provider.topEvents();
    await provider.topEvents();
    expect(upstream.topEvents).toHaveBeenCalledTimes(2);
  });

  it("a provider without a feed stays without one", () => {
    const provider = withSportsCache({ topEvents: async () => body(0), eventMarkets: async () => body(0) }, { vendor: "v", cache: fakeCache() });
    expect(provider.feed).toBeUndefined();
  });
});

describe("sportsServiceCacheable", () => {
  it("doesn't store a sport's events answer without events (the old server never cached it)", () => {
    expect(sportsServiceCacheable("eventsForSport", { success: true, data: { Sport: { sport_code: "BCHS", SBClass: [] } } })).toBe(false);
    expect(sportsServiceCacheable("eventsForSport", { success: true, data: {} })).toBe(false);
  });

  it("stores a sport's events with events (one or many, as the feed sends them)", () => {
    expect(sportsServiceCacheable("eventsForSport", { success: true, data: { Sport: { SBClass: { sb_class_id: "1" } } } })).toBe(true);
    expect(sportsServiceCacheable("eventsForSport", { success: true, data: { Sport: { SBClass: [{ sb_class_id: "1" }] } } })).toBe(true);
  });

  it.each<SportsOperation>(["sports", "marketTypes", "matchMarkets", "eventOdds", "eventMarkets", "topEvents"])(
    "stores every successful %s answer",
    (op) => {
      expect(sportsServiceCacheable(op, { success: true, data: {} })).toBe(true);
    },
  );
});

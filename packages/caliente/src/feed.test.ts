import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalienteClient, FeedResponse } from "./client";
import { createSportsFeed, feedCacheKey, type FeedCache } from "./feed";

// A minimal in-memory FeedCache (any object with these 3 methods works).
function memoryCache() {
  const store = new Map<string, unknown>();
  const cache: FeedCache & { store: Map<string, unknown> } = {
    store,
    getJson: async <T>(key: string) => (store.has(key) ? (structuredClone(store.get(key)) as T) : null),
    setJson: async (key, value) => (store.set(key, structuredClone(value)), true),
    ttl: async (key) => (store.has(key) ? 125 : -2),
  };
  return cache;
}

const response: FeedResponse = { status: "OK", Sport: { sport_code: "FOOT" } };
let request: ReturnType<typeof vi.fn<CalienteClient["request"]>>;
let client: CalienteClient;

beforeEach(() => {
  request = vi.fn<CalienteClient["request"]>(async () => structuredClone(response));
  client = { request };
});

describe("feedCacheKey", () => {
  it("sorts params so the same call always has the same key", () => {
    expect(feedCacheKey("get_events_for_type", { sb_type_id: 1, lang: "en" })).toBe("caliente:get_events_for_type:lang=en&sb_type_id=1");
    expect(feedCacheKey("k", { b: 2, a: 1 })).toBe(feedCacheKey("k", { a: 1, b: 2 }));
    expect(feedCacheKey("k", { q: "a&b=c" })).toBe("caliente:k:q=a%26b%3Dc");
  });
});

describe("createSportsFeed: the same feed calls as laneta-server", () => {
  it.each<[string, (f: ReturnType<typeof createSportsFeed>) => Promise<unknown>, string, Record<string, string>, boolean]>([
    ["getSports", (f) => f.getSports(), "get_sports", {}, true],
    ["getMarketTypes", (f) => f.getMarketTypes("FOOT"), "get_active_mkt_sorts_for_sport", { lang: "en", sport_code: "FOOT" }, false],
    ["getEventsForSport", (f) => f.getEventsForSport("FOOT"), "get_events_for_sport", { sport_code: "FOOT" }, true],
    ["getEventsForType", (f) => f.getEventsForType("19157"), "get_events_for_type", { lang: "en", sb_type_id: "19157" }, true],
    ["getMatchMarkets", (f) => f.getMatchMarkets("FOOT", "MRES"), "get_match_markets_for_sport", { lang: "en", sport_code: "FOOT", mkt_sort: "MRES" }, false],
    ["getEventOdds", (f) => f.getEventOdds("26301", "MRES"), "get_all_markets_for_event", { lang: "en", ev_id: "26301", mkt_sort: "MRES" }, false],
    ["getEventMarkets", (f) => f.getEventMarkets("26301"), "get_all_markets_for_event", { lang: "en", ev_id: "26301" }, false],
  ])("%s", async (_name, call, feedKey, params, requireSportData) => {
    await call(createSportsFeed({ client }));
    expect(request).toHaveBeenCalledWith(feedKey, params, { requireSportData });
  });
});

describe("caching", () => {
  it("first call fetches and stores for 180 s, the next is served from cache with the time left", async () => {
    const cache = memoryCache();
    const setJson = vi.spyOn(cache, "setJson");
    const feed = createSportsFeed({ client, cache });

    expect(await feed.getEventsForType("19157")).toEqual({
      data: response,
      cache: { cached: false, ttl: 180, ttlMinutes: 3, ttlSeconds: 0 },
    });
    expect(setJson).toHaveBeenCalledWith("caliente:get_events_for_type:lang=en&sb_type_id=19157", response, 180);

    expect(await feed.getEventsForType("19157")).toEqual({
      data: response,
      cache: { cached: true, ttl: 125, ttlMinutes: 2, ttlSeconds: 5 },
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("caches each call separately", async () => {
    const feed = createSportsFeed({ client, cache: memoryCache() });
    await feed.getEventOdds("1", "MRES");
    await feed.getEventOdds("1", "HCTG");
    await feed.getEventMarkets("1");
    await feed.getEventOdds("1", "MRES");
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("never caches the sports list or market types", async () => {
    const cache = memoryCache();
    const feed = createSportsFeed({ client, cache });
    await feed.getSports();
    await feed.getSports();
    await feed.getMarketTypes("FOOT");
    expect(request).toHaveBeenCalledTimes(3);
    expect(cache.store.size).toBe(0);
  });

  it("answers even if storing in the cache fails", async () => {
    const cache = memoryCache();
    cache.setJson = async () => Promise.reject(new Error("redis down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await createSportsFeed({ client, cache }).getEventMarkets("1");
    expect(result.cache.cached).toBe(false);
    await new Promise((r) => setImmediate(r));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cache write failed"));
    warn.mockRestore();
  });

  it("doesn't cache failed calls", async () => {
    const cache = memoryCache();
    request.mockRejectedValueOnce(new Error("feed down"));
    const feed = createSportsFeed({ client, cache });
    await expect(feed.getEventMarkets("1")).rejects.toThrow("feed down");
    expect(cache.store.size).toBe(0);
  });

  it("works without a cache (every call goes to the feed)", async () => {
    const feed = createSportsFeed({ client });
    await feed.getEventMarkets("1");
    const second = await feed.getEventMarkets("1");
    expect(second.cache.cached).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

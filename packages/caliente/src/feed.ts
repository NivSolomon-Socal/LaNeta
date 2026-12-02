import type { CalienteClient, FeedParams, FeedResponse } from "./client";

/**
 * The cache operations the sports feed needs. Declared here (not imported from
 * @laneta/redis) so this package doesn't depend on Redis: any object with these
 * methods works, including @laneta/redis's RedisCache and MemoryCache.
 * Implementations should not throw; failures count as misses. `setJson` must
 * copy (serialize) the value before returning, since callers go on to sort or
 * filter the same object for their response.
 */
export interface FeedCache {
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  ttl(key: string): Promise<number>;
}

/** No caching: every call goes to Caliente. */
export const noCache: FeedCache = {
  getJson: async () => null,
  setJson: async () => false,
  ttl: async () => -2,
};

/** How long feed responses are cached (the feed refreshes pre-match odds every 3 minutes). */
export const FEED_CACHE_TTL_SECONDS = 180;

/** Cache metadata returned to clients, as in laneta-server (`cache` in the response). */
export interface CacheInfo {
  cached: boolean;
  ttl: number;
  ttlMinutes: number;
  ttlSeconds: number;
}

export interface CachedFeed {
  data: FeedResponse;
  cache: CacheInfo;
}

/** "caliente:<feed key>:<params sorted by name>", e.g. caliente:get_events_for_type:lang=en&sb_type_id=19157 */
export function feedCacheKey(feedKey: string, params: FeedParams): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${encodeURIComponent(String(params[k]))}`)
    .join("&");
  return `caliente:${feedKey}:${sorted}`;
}

function cacheInfo(cached: boolean, ttl: number): CacheInfo {
  const seconds = Math.max(0, ttl);
  return { cached, ttl: seconds, ttlMinutes: Math.floor(seconds / 60), ttlSeconds: seconds % 60 };
}

export interface SportsFeed {
  /** All sports (Spanish names, as before). Not cached. */
  getSports(): Promise<FeedResponse>;
  /** Market types ("mkt sorts") for a sport. Not cached. */
  getMarketTypes(sportCode: string): Promise<FeedResponse>;
  getEventsForSport(sportCode: string): Promise<CachedFeed>;
  /** Events of one league / tournament (SBType). */
  getEventsForType(sbTypeId: string): Promise<CachedFeed>;
  getMatchMarkets(sportCode: string, mktSort: string): Promise<CachedFeed>;
  /** One market type for an event. */
  getEventOdds(eventId: string, mktSort: string): Promise<CachedFeed>;
  /** Every market (with selections and prices) for an event. */
  getEventMarkets(eventId: string): Promise<CachedFeed>;
}

/**
 * The feed calls behind /api/sports, with laneta-server's params and caching:
 * responses are cached for 180 s; on a hit the remaining TTL is reported.
 */
export function createSportsFeed({ client, cache = noCache }: { client: CalienteClient; cache?: FeedCache }): SportsFeed {
  async function cached(feedKey: string, params: FeedParams, requireSportData: boolean): Promise<CachedFeed> {
    const key = feedCacheKey(feedKey, params);
    const hit = await cache.getJson<FeedResponse>(key);
    if (hit) return { data: hit, cache: cacheInfo(true, await cache.ttl(key)) };

    const data = await client.request(feedKey, params, { requireSportData });
    // Store in the background; a failed write must not fail the request.
    cache.setJson(key, data, FEED_CACHE_TTL_SECONDS).catch((error: unknown) => {
      console.warn(`[caliente] cache write failed for ${feedKey}: ${(error as Error).message}`);
    });
    return { data, cache: cacheInfo(false, FEED_CACHE_TTL_SECONDS) };
  }

  return {
    getSports: () => client.request("get_sports", {}, { requireSportData: true }),
    getMarketTypes: (sportCode) =>
      client.request("get_active_mkt_sorts_for_sport", { lang: "en", sport_code: sportCode }, { requireSportData: false }),
    // No lang here (as before), so names come back in the feed's default language.
    getEventsForSport: (sportCode) => cached("get_events_for_sport", { sport_code: sportCode }, true),
    getEventsForType: (sbTypeId) => cached("get_events_for_type", { lang: "en", sb_type_id: sbTypeId }, true),
    getMatchMarkets: (sportCode, mktSort) =>
      cached("get_match_markets_for_sport", { lang: "en", sport_code: sportCode, mkt_sort: mktSort }, false),
    getEventOdds: (eventId, mktSort) =>
      cached("get_all_markets_for_event", { lang: "en", ev_id: eventId, mkt_sort: mktSort }, false),
    getEventMarkets: (eventId) => cached("get_all_markets_for_event", { lang: "en", ev_id: eventId }, false),
  };
}

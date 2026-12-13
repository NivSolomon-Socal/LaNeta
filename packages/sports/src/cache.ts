import { normalizeTimeZone } from "./timezone";
import type { SportsBody, SportsFeed, SportsProvider, TopEventsOptions } from "./provider";

/**
 * Response caching for any SportsProvider, with laneta-server's rules
 * (its feed client in services/, services/cacheService.js, routes/topEvents.js):
 *
 * | Operation                          | Cached | TTL   |
 * |------------------------------------|--------|-------|
 * | events for a sport / a league      | yes    | 180 s |
 * | one event's odds of a market type  | yes    | 180 s |
 * | one event's markets                | yes, without `search`; the search filter runs on every answer | 180 s |
 * | top events                         | the whole answer; one provider call per key at a time | 900 s |
 * | sports list, market types, match markets | no | — |
 *
 * - Cached feed answers carry laneta-server's `cache` field: on a hit
 *   `{ cached: true, ttl, ttlMinutes, ttlSeconds }` with the time left, on a
 *   miss `{ cached: false, ttl: 180, ttlMinutes: 3, ttlSeconds: 0 }`. Top
 *   events come back exactly as they were stored.
 * - Writes don't hold up the answer (fire and forget); errors are never cached.
 * - A store that is down makes every read a miss (RedisCache never throws), so
 *   calls go to the provider, as laneta-server did without Redis.
 *
 * Differences forced by the new API: keys carry the vendor, use `sports:`
 * instead of laneta-server's vendor-named prefix (no vendor names in code), and the top-events key
 * also carries `timezone`, an option laneta-server didn't have.
 */

/** What the cache needs from a store; RedisCache and MemoryCache from @laneta/redis fit. */
export interface SportsCacheStore {
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  /** Seconds left; -2 when the key is missing. */
  ttl(key: string): Promise<number>;
}

export interface SportsCacheOptions {
  /** The vendor this provider serves; part of every key. */
  vendor: string;
  store: SportsCacheStore;
  /** Called when a background write fails. Defaults to console.error. */
  onError?: (message: string, error: unknown) => void;
}

/** laneta-server CacheService.DEFAULT_TTL, used for every cached feed call. */
export const FEED_CACHE_TTL_SECONDS = 180;
/** laneta-server RESPONSE_TTL_SEC for the /api/top-events answer. */
export const TOP_EVENTS_CACHE_TTL_SECONDS = 900;
/** laneta-server filtered markets by name only for a search of 2+ characters. */
export const MARKET_SEARCH_MIN_LENGTH = 2;

export interface CacheInfo {
  cached: boolean;
  ttl: number;
  ttlMinutes: number;
  ttlSeconds: number;
}

const info = (cached: boolean, ttl: number): CacheInfo => ({
  cached,
  ttl,
  ttlMinutes: Math.floor(ttl / 60),
  ttlSeconds: ttl % 60,
});

/**
 * `sports:<vendor>:<operation>:<base64 of the params as JSON, keys sorted>`,
 * the shape of laneta-server's `<vendor prefix>:<endpoint>:<base64>` keys.
 */
export function feedCacheKey(vendor: string, operation: string, params: Record<string, string>): string {
  const sorted = Object.fromEntries(Object.keys(params).sort().map((k) => [k, params[k]]));
  return `sports:${vendor}:${operation}:${Buffer.from(JSON.stringify(sorted)).toString("base64")}`;
}

/**
 * laneta-server's `top-events-response:days:<d>:odds:<bool>`, plus the vendor,
 * `ai` and the time zone. Missing options take laneta-server's defaults (7 days,
 * odds and ai on), so a request without them shares the key of one that names them.
 *
 * `ai` is part of the key, unlike in laneta-server: without it the answer to
 * `?ai=false` (no hot games, `hotGames: []`) was stored under the key of a request
 * that wants them, and served to it for 900 s. The worker's hot-game alerts read
 * `hotGames` from this answer, so one such call before their run meant no alerts.
 */
export function topEventsCacheKey(vendor: string, { days, odds, ai, timezone }: TopEventsOptions = {}): string {
  // One zone, one key: any spelling of it must not get an entry of its own (an
  // unknown zone never gets here; it is a 400 from the route).
  const zone = timezone ? (normalizeTimeZone(timezone) ?? timezone.toLowerCase()) : "default";
  return `top-events-response:${vendor}:days:${days ?? "7"}:odds:${odds !== "false"}:ai:${ai !== "false"}:tz:${zone}`;
}

type Market = { name?: unknown };

/** laneta-server's search on GET /event/:id/markets: market name contains the text, case-insensitive. */
export function filterMarkets(body: SportsBody, search: string | undefined): SportsBody {
  const text = (search ?? "").toLowerCase().trim();
  if (text.length < MARKET_SEARCH_MIN_LENGTH) return body;
  const data = (body as { data?: { event?: { markets?: unknown } } }).data;
  const markets = data?.event?.markets;
  if (!Array.isArray(markets)) return body;
  return {
    ...body,
    data: {
      ...data,
      event: {
        ...data!.event,
        markets: (markets as Market[]).filter((m) => (typeof m?.name === "string" ? m.name : "").toLowerCase().includes(text)),
      },
    },
  };
}

export function withSportsCache(provider: SportsProvider, { vendor, store, onError }: SportsCacheOptions): SportsProvider {
  const fail = onError ?? ((message: string, error: unknown) => console.error(message, error));

  function write(key: string, value: unknown, ttlSeconds: number): void {
    // RedisCache logs its own failures and resolves false; this catches stores that throw.
    store.setJson(key, value, ttlSeconds).catch((error) => fail(`[sports-cache] background cache write failed for ${key}`, error));
  }

  /** A feed call cached for FEED_CACHE_TTL_SECONDS, answered with laneta-server's `cache` field. */
  async function cachedFeed(operation: string, params: Record<string, string>, load: () => Promise<SportsBody>): Promise<SportsBody> {
    const key = feedCacheKey(vendor, operation, params);
    const hit = await store.getJson<SportsBody>(key);
    if (hit) return { ...hit, cache: info(true, await store.ttl(key)) };

    const { cache: _upstreamCache, ...body } = await load();
    write(key, body, FEED_CACHE_TTL_SECONDS);
    return { ...body, cache: info(false, FEED_CACHE_TTL_SECONDS) } as SportsBody;
  }

  const feed: SportsFeed | undefined = provider.feed && {
    sports: () => provider.feed!.sports(),
    marketTypes: (sportCode) => provider.feed!.marketTypes(sportCode),
    matchMarkets: (sportCode, marketType) => provider.feed!.matchMarkets(sportCode, marketType),
    eventsForSport: (sportCode) => cachedFeed("events-for-sport", { sportCode }, () => provider.feed!.eventsForSport(sportCode)),
    eventsForLeague: (sportCode, leagueId) =>
      cachedFeed("events-for-league", { sportCode, leagueId }, () => provider.feed!.eventsForLeague(sportCode, leagueId)),
    eventOdds: (eventId, marketType) =>
      cachedFeed("event-odds", { eventId, marketType }, () => provider.feed!.eventOdds(eventId, marketType)),
  };

  // Top events take ~30 s to rebuild. While one call per key is running, other
  // requests for the same key wait for it instead of each calling the provider.
  // Per process: with several instances each makes one call. A failure reaches
  // every waiter and is not cached; the next request tries again.
  const topEventsInFlight = new Map<string, Promise<SportsBody>>();

  return {
    // The whole answer for 900 s, returned as stored (no `cache` rewrite), as /api/top-events did.
    async topEvents(options = {}) {
      const key = topEventsCacheKey(vendor, options);
      const hit = await store.getJson<SportsBody>(key);
      if (hit) return hit;
      let call = topEventsInFlight.get(key);
      if (!call) {
        call = provider
          .topEvents(options)
          .then((body) => {
            write(key, body, TOP_EVENTS_CACHE_TTL_SECONDS);
            return body;
          })
          .finally(() => topEventsInFlight.delete(key));
        topEventsInFlight.set(key, call);
      }
      return call;
    },

    // Cached without the search; the filter runs on every answer, cached or not.
    async eventMarkets(eventId, search) {
      const body = await cachedFeed("event-markets", { eventId }, () => provider.eventMarkets(eventId));
      return filterMarkets(body, search);
    },

    ...(feed && { feed }),
    ...(provider.populate && { populate: () => provider.populate!() }),
  };
}

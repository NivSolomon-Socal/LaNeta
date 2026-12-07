import { createHash } from "node:crypto";
import type { SportsBody, SportsFeed, SportsProvider, TopEventsOptions } from "./provider";

/**
 * A read-through cache in front of any SportsProvider, like laneta-server's
 * CacheService in front of the Caliente feed and /api/top-events.
 *
 * It takes the cache as a dependency (anything with getJson / setJson, such as
 * @laneta/redis's RedisCache or MemoryCache), so this package doesn't depend on
 * Redis. Only successful answers are stored: errors (including 404s) are thrown
 * before anything is written, and the `cacheable` hook can refuse an empty
 * answer. A cache that fails (Redis down) never fails the call: it loads from
 * the provider instead.
 */

/** The part of @laneta/redis's Cache this needs (structurally compatible). */
export interface SportsCache {
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
}

export type SportsOperation = keyof SportsFeed | "eventMarkets" | "topEvents";

/** Seconds each answer is kept, from laneta-server. */
export const SPORTS_CACHE_TTL = {
  /** Feed reads, odds and markets: calienteApi.js cached every feed call for 180 s. */
  feed: 180,
  /**
   * The whole /api/top-events answer: routes/topEvents.js cached its response for
   * RESPONSE_TTL_SEC = 900 s (topEventsResponseBuilder.js). The longer-lived
   * pieces it was built from (event list 1 h, hot games 1 h, accumulated hot
   * games 7 d) are the sports service's own business now.
   */
  topEvents: 900,
} as const;

type Params = Record<string, string | undefined>;

/** Stable hash of the parameters: key order and undefined values don't matter. */
function hashParams(params: Params): string {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 32);
}

/** `sports:<vendor>:<operation>:<hash>`, or `top-events:<vendor>:<hash>`. */
export function sportsCacheKey(vendor: string, operation: SportsOperation, params: Params = {}): string {
  const hash = hashParams(params);
  return operation === "topEvents" ? `top-events:${vendor}:${hash}` : `sports:${vendor}:${operation}:${hash}`;
}

export interface SportsCacheOptions {
  /** The vendor this provider serves: part of every key. */
  vendor: string;
  cache: SportsCache;
  /** Return false to serve a successful answer without storing it (e.g. an empty one). */
  cacheable?: (operation: SportsOperation, body: SportsBody) => boolean;
  /** Called when the cache itself fails (the call still succeeds). */
  onError?: (operation: string, error: unknown) => void;
}

const warn = (operation: string, error: unknown) =>
  console.warn(`[sports-cache] ${operation} failed: ${error instanceof Error ? error.message : String(error)}`);

/** Wraps `provider` so its reads go through `cache`. */
export function withSportsCache(provider: SportsProvider, options: SportsCacheOptions): SportsProvider {
  const { vendor, cache, cacheable = () => true, onError = warn } = options;
  // Identical calls that arrive while one is loading share it (top events can
  // take 30 s cold), so a cold key costs one upstream call per instance.
  const inFlight = new Map<string, Promise<SportsBody>>();

  async function read(key: string): Promise<SportsBody | null> {
    try {
      const hit = await cache.getJson<SportsBody>(key);
      return hit?.success === true ? hit : null;
    } catch (error) {
      onError(`get ${key}`, error);
      return null;
    }
  }

  function write(key: string, body: SportsBody, ttlSeconds: number): void {
    // Not awaited (as in laneta-server): a slow cache never slows the answer.
    try {
      cache.setJson(key, body, ttlSeconds).catch((error: unknown) => onError(`set ${key}`, error));
    } catch (error) {
      onError(`set ${key}`, error);
    }
  }

  function cached(operation: SportsOperation, params: Params, ttlSeconds: number, load: () => Promise<SportsBody>): Promise<SportsBody> {
    const key = sportsCacheKey(vendor, operation, params);
    const pending = inFlight.get(key);
    if (pending) return pending;
    const run = (async () => {
      const hit = await read(key);
      if (hit) return hit;
      const body = await load();
      if (cacheable(operation, body)) write(key, body, ttlSeconds);
      return body;
    })();
    inFlight.set(key, run);
    const done = () => inFlight.delete(key);
    run.then(done, done);
    return run;
  }

  const feedTtl = SPORTS_CACHE_TTL.feed;
  const { feed } = provider;

  return {
    topEvents: (options: TopEventsOptions = {}) =>
      cached("topEvents", { ...options }, SPORTS_CACHE_TTL.topEvents, () => provider.topEvents(options)),

    eventMarkets: (eventId, search) =>
      cached("eventMarkets", { eventId, search: search || undefined }, feedTtl, () => provider.eventMarkets(eventId, search)),

    ...(feed && {
      feed: {
        sports: () => cached("sports", {}, feedTtl, () => feed.sports()),
        eventsForSport: (sportCode) => cached("eventsForSport", { sportCode }, feedTtl, () => feed.eventsForSport(sportCode)),
        eventsForLeague: (sportCode, leagueId) =>
          cached("eventsForLeague", { sportCode, leagueId }, feedTtl, () => feed.eventsForLeague(sportCode, leagueId)),
        marketTypes: (sportCode) => cached("marketTypes", { sportCode }, feedTtl, () => feed.marketTypes(sportCode)),
        matchMarkets: (sportCode, marketType) =>
          cached("matchMarkets", { sportCode, marketType }, feedTtl, () => feed.matchMarkets(sportCode, marketType)),
        eventOdds: (eventId, marketType) =>
          cached("eventOdds", { eventId, marketType }, feedTtl, () => feed.eventOdds(eventId, marketType)),
      } satisfies SportsFeed,
    }),
  };
}

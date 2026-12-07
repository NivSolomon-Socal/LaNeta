import type { SportsOperation } from "../cache";
import { SportsError } from "../errors";
import type { SportsBody, SportsProvider } from "../provider";
import type { SportsServiceClient } from "./client";

/**
 * A SportsProvider backed by the La Neta sports service, for one vendor: every
 * call carries `?vendor=<id>`. The service serves several vendors, so this one
 * implementation covers all of them; it answers 501 itself on raw-feed
 * endpoints for vendors whose feed it can't browse. Successful responses are
 * the service's bodies unchanged (see integration.md for their shapes).
 *
 * The service doesn't say "not found" on its raw-feed endpoints: an unknown
 * sport, a real sport with no events and an unknown league all come back as the
 * same 400, an unknown event's odds as a 200 without `Sport`, and an unknown
 * sport's market types as a 200 with none. So when a call comes back like that,
 * this provider looks the sport (and market type) up in the vendor's own lists
 * and answers 404 for what doesn't exist, or an empty sport for one that does.
 * The lists are fetched only after such a miss and kept for a few minutes. If
 * the lookup itself fails, the original answer stands.
 */

// Top events took 6-8 s warm and over 30 s cold in testing (odds lookups for ~70 hot games).
const TOP_EVENTS_TIMEOUT_MS = 60_000;
/** How long the sports list and a sport's market types are kept for not-found checks. */
export const LOOKUP_TTL_MS = 10 * 60_000;

export interface SportsServiceProviderOptions {
  /** Injected in tests. */
  now?: () => number;
}

const seg = encodeURIComponent;

// The raw feed is XML turned into JSON: a list of one comes back as an object.
const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);
const dataOf = (body: SportsBody) => ((body as { data?: unknown }).data ?? {}) as Record<string, unknown>;

type Sport = { sport_code?: string; name?: string };

const notFound = (message: string, cause?: SportsError) =>
  new SportsError(404, message, cause && { source: cause.source, upstreamStatus: cause.upstreamStatus, upstreamMessage: cause.upstreamMessage });

/** A 400 from the service: on the raw-feed endpoints, usually "nothing for these ids". */
const isUpstream400 = (err: unknown): err is SportsError => err instanceof SportsError && err.upstreamStatus === 400;

export function createSportsServiceProvider(
  client: SportsServiceClient,
  vendor: string,
  { now = Date.now }: SportsServiceProviderOptions = {},
): SportsProvider {
  const lookups = new Map<string, { at: number; value: Promise<unknown> }>();

  /** Cached for LOOKUP_TTL_MS; a failed lookup isn't kept. */
  function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = lookups.get(key);
    if (hit && now() - hit.at < LOOKUP_TTL_MS) return hit.value as Promise<T>;
    const value = load();
    lookups.set(key, { at: now(), value });
    value.catch(() => lookups.get(key)?.value === value && lookups.delete(key));
    return value;
  }

  const sportsOf = (body: SportsBody) => arr(dataOf(body).Sport as Sport | Sport[]);
  const getSports = () => client.get("/api/sports/list", { vendor });
  const sportsList = () => cached("sports", () => getSports().then(sportsOf));
  const marketTypesOf = (sportCode: string) =>
    cached(`market-types:${sportCode}`, () =>
      client
        .get(`/api/sports/market-types/${seg(sportCode)}`, { vendor })
        .then((body) => arr(dataOf(body).MktSort as { mkt_sort?: string } | { mkt_sort?: string }[]).map((m) => m.mkt_sort)),
    );

  /** The sport from the vendor's list, null when it isn't there, undefined when the lookup failed. */
  async function findSport(sportCode: string): Promise<Sport | null | undefined> {
    try {
      return (await sportsList()).find((s) => s.sport_code === sportCode) ?? null;
    } catch {
      return undefined;
    }
  }

  async function hasMarketType(sportCode: string, marketType: string): Promise<boolean | undefined> {
    try {
      return (await marketTypesOf(sportCode)).includes(marketType);
    } catch {
      return undefined;
    }
  }

  /**
   * Calls `load`; when it answers with a 400 or with `empty(body)`, runs `miss`
   * with the sport looked up. `miss` returns a body or throws; returning
   * undefined keeps the original answer.
   */
  async function withMiss(
    sportCode: string,
    load: () => Promise<SportsBody>,
    empty: (body: SportsBody) => boolean,
    miss: (sport: Sport | null, cause?: SportsError) => Promise<SportsBody | undefined> | SportsBody | undefined,
  ): Promise<SportsBody> {
    let body: SportsBody | undefined;
    let cause: SportsError | undefined;
    try {
      body = await load();
      if (!empty(body)) return body;
    } catch (err) {
      if (!isUpstream400(err)) throw err;
      cause = err;
    }
    const sport = await findSport(sportCode);
    const answer = sport === undefined ? undefined : await miss(sport, cause);
    if (answer) return answer;
    if (cause) throw cause;
    return body!;
  }

  const noSport = (body: SportsBody) => sportsOf(body).length === 0;

  return {
    topEvents: ({ days, timezone, odds, ai } = {}) =>
      client.get("/api/top-events", { vendor, days, timezone, odds, ai }, { timeoutMs: TOP_EVENTS_TIMEOUT_MS }),

    async eventMarkets(eventId, search) {
      try {
        return await client.get(`/api/sports/event/${seg(eventId)}/markets`, { vendor, search: search || undefined });
      } catch (err) {
        if (err instanceof SportsError && err.status === 404) throw notFound("Event not found", err);
        throw err;
      }
    },

    // The service calls a market type "mktSort".
    feed: {
      async sports() {
        const body = await getSports();
        lookups.set("sports", { at: now(), value: Promise.resolve(sportsOf(body)) });
        return body;
      },

      // A real sport with no events: the sport with an empty list, in the feed's shape.
      eventsForSport: (sportCode) =>
        withMiss(sportCode, () => client.get(`/api/sports/${seg(sportCode)}`, { vendor }), noSport, (sport, cause) => {
          if (!sport) throw notFound("Sport not found", cause);
          return { success: true, data: { Sport: { sport_code: sport.sport_code, name: sport.name, SBClass: [] } } };
        }),

      eventsForLeague: (sportCode, leagueId) =>
        withMiss(sportCode, () => client.get(`/api/sports/${seg(sportCode)}/${seg(leagueId)}`, { vendor }), noSport, (sport, cause) => {
          throw notFound(sport ? "League not found" : "Sport not found", cause);
        }),

      // A real sport with no market types keeps its (empty) answer.
      marketTypes: (sportCode) =>
        withMiss(
          sportCode,
          () => client.get(`/api/sports/market-types/${seg(sportCode)}`, { vendor }),
          (body) => arr(dataOf(body).MktSort).length === 0,
          (sport, cause) => {
            if (!sport) throw notFound("Sport not found", cause);
            return undefined;
          },
        ),

      // 200 without `Sport`: no matches for a real sport (kept), or an unknown sport.
      // 400: an unknown sport, or a market type the sport doesn't have.
      matchMarkets: (sportCode, marketType) =>
        withMiss(
          sportCode,
          () => client.get(`/api/sports/match-markets/${seg(sportCode)}`, { vendor, mktSort: marketType }),
          noSport,
          async (sport, cause) => {
            if (!sport) throw notFound("Sport not found", cause);
            if (cause && (await hasMarketType(sportCode, marketType)) === false) throw notFound("Market type not found", cause);
            return undefined;
          },
        ),

      // The event comes back (with or without markets of this type) whenever it exists.
      async eventOdds(eventId, marketType) {
        const body = await client.get(`/api/sports/event/${seg(eventId)}/odds`, { vendor, mktSort: marketType });
        if (noSport(body)) throw notFound("Event not found");
        return body;
      },
    },
  };
}

/**
 * For withSportsCache: which successful answers may be stored. A sport's
 * events answer with no events at all (the empty sport this provider answers
 * with) isn't stored: laneta-server treated that answer as an error, so it was
 * never cached, and new events show up on the next call.
 */
export function sportsServiceCacheable(operation: SportsOperation, body: SportsBody): boolean {
  if (operation !== "eventsForSport") return true;
  const sports = arr(dataOf(body).Sport as { SBClass?: unknown } | { SBClass?: unknown }[]);
  return sports.some((sport) => arr(sport.SBClass).length > 0);
}

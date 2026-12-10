import { SportsError } from "../errors";
import type { SportsBody, SportsFeed } from "../provider";
import { sortEventsByStartTime } from "../sports-service/sort-events";
import type { OddsFeedClient, Raw } from "./client";

/**
 * The raw-feed routes served straight from the odds feed (laneta-server
 * the feed client in laneta-server's services/). Bodies are `{ success: true, data: <ContentAPI> }`,
 * the same envelope the sports service answers with, so the routes and the cache
 * wrapper treat both alike.
 *
 * Not-found answers follow the new API (see the sports-service provider): an
 * unknown sport, league or event is a 404, a real sport with no events an empty
 * sport. laneta-server answered 400 "No sport data in response" for all of them.
 */

const ok = (data: Raw): SportsBody => {
  const { status: _status, ...rest } = data;
  return { success: true, data: rest };
};
const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);
const noSport = (body: SportsBody) => !(body.data as Raw)?.Sport;

export function createOddsFeed(client: OddsFeedClient): SportsFeed {
  const getSports = () => client.request("get_sports", {}, { requireSport: true }).then(ok);

  async function findSport(sportCode: string) {
    try {
      const list = arr(((await getSports()).data as Raw).Sport);
      return list.find((s: Raw) => s.sport_code === sportCode) ?? null;
    } catch {
      return undefined; // lookup failed: keep the original answer
    }
  }

  const sorted = (body: SportsBody) => {
    sortEventsByStartTime((body.data as Raw).Sport);
    return body;
  };

  return {
    sports: getSports,

    async eventsForSport(sportCode) {
      try {
        return sorted(ok(await client.request("get_events_for_sport", { sport_code: sportCode }, { requireSport: true })));
      } catch (err) {
        if (!(err instanceof SportsError) || err.status !== 404) throw err;
        const sport = await findSport(sportCode);
        if (sport === null) throw new SportsError(404, "Sport not found", err);
        if (sport === undefined) throw err; // the lookup itself failed
        return ok({ Sport: { sport_code: sport.sport_code, name: sport.name, SBClass: [] } });
      }
    },

    async eventsForLeague(sportCode, leagueId) {
      try {
        return sorted(ok(await client.request("get_events_for_type", { lang: "en", sb_type_id: leagueId }, { requireSport: true })));
      } catch (err) {
        if (err instanceof SportsError && err.status === 404) {
          const sport = await findSport(sportCode);
          throw new SportsError(404, sport === null ? "Sport not found" : "League not found", err);
        }
        throw err;
      }
    },

    async marketTypes(sportCode) {
      const body = ok(await client.request("get_active_mkt_sorts_for_sport", { lang: "en", sport_code: sportCode }));
      if (arr((body.data as Raw).MktSort).length === 0 && (await findSport(sportCode)) === null) throw new SportsError(404, "Sport not found");
      return body;
    },

    async matchMarkets(sportCode, marketType) {
      const body = ok(await client.request("get_match_markets_for_sport", { lang: "en", sport_code: sportCode, mkt_sort: marketType }));
      if (noSport(body) && (await findSport(sportCode)) === null) throw new SportsError(404, "Sport not found");
      return body;
    },

    async eventOdds(eventId, marketType) {
      const body = ok(await client.request("get_all_markets_for_event", { lang: "en", ev_id: eventId, mkt_sort: marketType }));
      if (noSport(body)) throw new SportsError(404, "Event not found");
      return body;
    },
  };
}

/** One event with all its markets and prices (laneta-server `getAllMarketsWithOddsForEvent`). */
export async function allMarketsForEvent(client: OddsFeedClient, eventId: string): Promise<Raw> {
  return client.request("get_all_markets_for_event", { lang: "en", ev_id: eventId });
}

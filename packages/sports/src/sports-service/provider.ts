import type { SportsProvider } from "../provider";
import type { SportsServiceClient } from "./client";

/**
 * A SportsProvider backed by the La Neta sports service, for one vendor: every
 * call carries `?vendor=<id>`. The service serves several vendors, so this one
 * implementation covers all of them; it answers 501 itself on raw-feed
 * endpoints for vendors whose feed it can't browse. Responses are the
 * service's bodies unchanged (see integration.md for their shapes).
 */

// Top events took 6-8 s warm and over 30 s cold in testing (odds lookups for ~70 hot games).
const TOP_EVENTS_TIMEOUT_MS = 60_000;

const seg = encodeURIComponent;

export function createSportsServiceProvider(client: SportsServiceClient, vendor: string): SportsProvider {
  return {
    topEvents: ({ days, timezone, odds, ai } = {}) =>
      client.get("/api/top-events", { vendor, days, timezone, odds, ai }, { timeoutMs: TOP_EVENTS_TIMEOUT_MS }),
    eventMarkets: (eventId, search) =>
      client.get(`/api/sports/event/${seg(eventId)}/markets`, { vendor, search: search || undefined }),
    // The service calls a market type "mktSort".
    feed: {
      sports: () => client.get("/api/sports/list", { vendor }),
      eventsForSport: (sportCode) => client.get(`/api/sports/${seg(sportCode)}`, { vendor }),
      eventsForLeague: (sportCode, leagueId) => client.get(`/api/sports/${seg(sportCode)}/${seg(leagueId)}`, { vendor }),
      marketTypes: (sportCode) => client.get(`/api/sports/market-types/${seg(sportCode)}`, { vendor }),
      matchMarkets: (sportCode, marketType) =>
        client.get(`/api/sports/match-markets/${seg(sportCode)}`, { vendor, mktSort: marketType }),
      eventOdds: (eventId, marketType) =>
        client.get(`/api/sports/event/${seg(eventId)}/odds`, { vendor, mktSort: marketType }),
    },
  };
}

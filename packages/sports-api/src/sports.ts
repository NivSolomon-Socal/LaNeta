import type { SportsApiBody, SportsApiClient, Vendor } from "./client";

/**
 * The sports service's read endpoints, one method each. Responses are the
 * service's bodies unchanged (see integration.md for their shapes).
 */
export interface SportsApi {
  /** Upcoming events for the vendor's priority leagues, plus the AI-picked hot games. */
  topEvents(vendor: Vendor, options?: { days?: string; timezone?: string; odds?: string; ai?: string }): Promise<SportsApiBody>;
  /** One event with all of its markets, in the service's neutral format. */
  eventMarkets(vendor: Vendor, eventId: string, search?: string): Promise<SportsApiBody>;
  // Caliente-only raw feed endpoints (the service answers 501 for other vendors).
  list(vendor: Vendor): Promise<SportsApiBody>;
  eventsForSport(vendor: Vendor, sportCode: string): Promise<SportsApiBody>;
  eventsForType(vendor: Vendor, sportCode: string, sbTypeId: string): Promise<SportsApiBody>;
  marketTypes(vendor: Vendor, sportCode: string): Promise<SportsApiBody>;
  matchMarkets(vendor: Vendor, sportCode: string, mktSort: string): Promise<SportsApiBody>;
  eventOdds(vendor: Vendor, eventId: string, mktSort: string): Promise<SportsApiBody>;
}

// Top events took 6-8 s warm and over 30 s cold in testing (odds lookups for ~70 hot games).
const TOP_EVENTS_TIMEOUT_MS = 60_000;

const seg = encodeURIComponent;

export function createSportsApi(client: SportsApiClient): SportsApi {
  return {
    topEvents: (vendor, { days, timezone, odds, ai } = {}) =>
      client.get("/api/top-events", { vendor, days, timezone, odds, ai }, { timeoutMs: TOP_EVENTS_TIMEOUT_MS }),
    eventMarkets: (vendor, eventId, search) =>
      client.get(`/api/sports/event/${seg(eventId)}/markets`, { vendor, search: search || undefined }),
    list: (vendor) => client.get("/api/sports/list", { vendor }),
    eventsForSport: (vendor, sportCode) => client.get(`/api/sports/${seg(sportCode)}`, { vendor }),
    eventsForType: (vendor, sportCode, sbTypeId) => client.get(`/api/sports/${seg(sportCode)}/${seg(sbTypeId)}`, { vendor }),
    marketTypes: (vendor, sportCode) => client.get(`/api/sports/market-types/${seg(sportCode)}`, { vendor }),
    matchMarkets: (vendor, sportCode, mktSort) =>
      client.get(`/api/sports/match-markets/${seg(sportCode)}`, { vendor, mktSort }),
    eventOdds: (vendor, eventId, mktSort) => client.get(`/api/sports/event/${seg(eventId)}/odds`, { vendor, mktSort }),
  };
}

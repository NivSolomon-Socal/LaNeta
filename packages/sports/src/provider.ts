/**
 * The contract every sports data source implements. A provider serves one
 * vendor (a sportsbook whose events and odds we show); the registry maps
 * vendor ids from configuration to providers, so routes never name a vendor.
 */

/** A successful response body: `{ success: true, ... }`. */
export type SportsBody = { success: true; [key: string]: unknown };

export interface TopEventsOptions {
  /** How many days ahead. */
  days?: string;
  /** IANA time zone for day boundaries. */
  timezone?: string;
  /** Include odds ("true" / "false"). */
  odds?: string;
  /** Include the AI-picked hot games ("true" / "false"). */
  ai?: string;
}

/**
 * Optional capability: browsing the vendor's own feed in its raw format.
 * Providers without it answer 501 on the feed routes.
 */
export interface SportsFeed {
  /** Available sports. */
  sports(): Promise<SportsBody>;
  /** All events of a sport, soonest first. */
  eventsForSport(sportCode: string): Promise<SportsBody>;
  /** Events of one league / tournament of a sport. */
  eventsForLeague(sportCode: string, leagueId: string): Promise<SportsBody>;
  /** Market types offered for a sport. */
  marketTypes(sportCode: string): Promise<SportsBody>;
  /** One market type across a sport's matches. */
  matchMarkets(sportCode: string, marketType: string): Promise<SportsBody>;
  /** One event's markets of one type. */
  eventOdds(eventId: string, marketType: string): Promise<SportsBody>;
}

/** Required operations, in the neutral (vendor-independent) format. */
export interface SportsProvider {
  /** Upcoming events for the vendor's priority leagues, plus the hot games. */
  topEvents(options?: TopEventsOptions): Promise<SportsBody>;
  /** One event with all of its markets. */
  eventMarkets(eventId: string, search?: string): Promise<SportsBody>;
  /** Present when the provider can serve the vendor's raw feed. */
  readonly feed?: SportsFeed;
  /**
   * Present when the provider can run the hot-game accumulation now (laneta-server
   * `POST /api/top-events/populate`). Answers when the run has finished.
   */
  populate?(): Promise<SportsBody>;
}

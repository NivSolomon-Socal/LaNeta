import { getEnv } from "../env";

/**
 * The bot's view of the La Neta sports API (`apps/api`: GET /api/top-events and
 * GET /api/sports/event/:id/markets, neutral format). The bot is its own
 * service, so it reads events and odds over HTTP like any other client, and
 * the API's cache and vendor configuration apply to it too.
 */

export interface TopEventsQuery {
  /** How many days ahead (the API clamps it to 1-7). */
  days: number;
  odds: boolean;
  ai: boolean;
}

export interface NeutralSelection {
  name: string;
  odds: number;
}

export interface NeutralMarket {
  type: string;
  order?: number;
  selections: NeutralSelection[];
}

export interface NeutralTopEvent {
  id: string;
  name: string;
  start_time: string;
  sport: string;
  league?: string;
}

export interface NeutralHotGame extends NeutralTopEvent {
  markets?: NeutralMarket[];
}

export interface TopEventsBody {
  events?: NeutralTopEvent[];
  hotGames?: NeutralHotGame[];
}

export interface EventMarketsBody {
  data?: { event?: { id: string; markets?: NeutralMarket[] } };
}

export interface SportsGateway {
  topEvents(query: TopEventsQuery): Promise<TopEventsBody>;
  eventMarkets(eventId: string): Promise<EventMarketsBody>;
}

const TIMEOUT_MS = 10_000;

export function createHttpSportsGateway(options: { baseUrl: string; apiKey?: string; fetchImpl?: typeof fetch }): SportsGateway {
  const doFetch = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, "");

  async function get<T>(path: string): Promise<T> {
    const response = await doFetch(`${base}${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json", ...(options.apiKey ? { "X-API-Key": options.apiKey } : {}) },
    });
    if (!response.ok) throw new Error(`Sports API ${path} answered ${response.status}`);
    return (await response.json()) as T;
  }

  return {
    topEvents: ({ days, odds, ai }) => get(`/api/top-events?days=${days}&odds=${odds}&ai=${ai}`),
    eventMarkets: (eventId) => get(`/api/sports/event/${encodeURIComponent(eventId)}/markets`),
  };
}

let gateway: SportsGateway | undefined;

export function getSports(): SportsGateway {
  const env = getEnv();
  gateway ??= createHttpSportsGateway({ baseUrl: env.LANETA_API_URL, apiKey: env.INTERNAL_API_KEY });
  return gateway;
}

/** Replaces the gateway (tests). */
export function setSports(next: SportsGateway | undefined): void {
  gateway = next;
}

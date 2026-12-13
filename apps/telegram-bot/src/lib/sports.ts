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
/** A cold top-events answer with the AI ranking can take ~30 s on the API. */
const AI_TIMEOUT_MS = 45_000;
/** How long the bot reuses a top-events answer (the API caches it far longer). */
const TOP_EVENTS_TTL_MS = 45_000;

export function createHttpSportsGateway(options: { baseUrl: string; apiKey?: string; fetchImpl?: typeof fetch }): SportsGateway {
  const doFetch = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, "");

  async function get<T>(path: string, timeoutMs = TIMEOUT_MS): Promise<T> {
    const response = await doFetch(`${base}${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json", ...(options.apiKey ? { "X-API-Key": options.apiKey } : {}) },
    });
    if (!response.ok) throw new Error(`Sports API ${path} answered ${response.status}`);
    return (await response.json()) as T;
  }

  return {
    topEvents: ({ days, odds, ai }) => get(`/api/top-events?days=${days}&odds=${odds}&ai=${ai}`, ai ? AI_TIMEOUT_MS : TIMEOUT_MS),
    eventMarkets: (eventId) => get(`/api/sports/event/${encodeURIComponent(eventId)}/markets`),
  };
}

/**
 * Reuses top-events answers for a short time, and shares one request between
 * identical calls made at the same moment: every tap in the bot re-reads a list,
 * and the API limits how often top events can be asked. Failures are not kept.
 */
export function withTopEventsCache(inner: SportsGateway, options: { ttlMs?: number; now?: () => number } = {}): SportsGateway {
  const ttl = options.ttlMs ?? TOP_EVENTS_TTL_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, { at: number; body: Promise<TopEventsBody> }>();
  return {
    eventMarkets: (eventId) => inner.eventMarkets(eventId),
    topEvents(query) {
      const key = `${query.days}:${query.odds}:${query.ai}`;
      const hit = entries.get(key);
      if (hit && now() - hit.at < ttl) return hit.body;
      const body = inner.topEvents(query);
      const entry = { at: now(), body };
      entries.set(key, entry);
      body.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return body;
    },
  };
}

let gateway: SportsGateway | undefined;

export function getSports(): SportsGateway {
  const env = getEnv();
  gateway ??= withTopEventsCache(createHttpSportsGateway({ baseUrl: env.LANETA_API_URL, apiKey: env.INTERNAL_API_KEY }));
  return gateway;
}

/** Replaces the gateway (tests). */
export function setSports(next: SportsGateway | undefined): void {
  gateway = next;
}

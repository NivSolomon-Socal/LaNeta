import type { OddsFeedClient, Raw } from "../odds-feed/client";
import type { SportsCacheStore } from "../cache";
import { isWithinDayRange } from "./dates";
import { enrichHotGamesWithOdds, mapLimited, type FetchOdds } from "./enrich";
import { extractUpcomingEvents, type UpcomingEvent } from "./extract";
import type { HotGame } from "./hot-game";
import { PRIORITY_LEAGUES, type PriorityLeague } from "./leagues";
import { rankHotGames, type Complete } from "./rank";

/**
 * The top-events pipeline, as laneta-server ran it (services/topEvents/*,
 * services/cacheService.js, routes/topEvents.js, services/scheduler/topEventsScheduler.js):
 * upcoming events of the priority leagues, the hot games ranked by a model,
 * games accumulated by the scheduler days ahead, odds fetched fresh per request.
 *
 * The feed, the model and the store are injected, so the logic runs (and is
 * tested) without a network. apps/worker will run `runAccumulation` on a cron.
 *
 * Not ported: laneta-server's lock against cache stampedes around `fetchTopEvents`
 * (the sports cache wrapper already stores the whole answer for 15 minutes).
 */

/** League feeds fetched at once (laneta-server fired all 12 together, which is what a 429 from the feed punishes). */
export const LEAGUE_CONCURRENCY = 4;

/** What the scheduler does each run (laneta-server ACCUMULATION_CONFIG). */
export const ACCUMULATION_CONFIG = {
  /** Don't select games less than 3 days out (too late to publish). */
  minDaysAhead: 3,
  maxDaysAhead: 7,
  newSelectionsPerRun: 10,
} as const;

/** The scheduler's cron: Monday and Thursday at 9:00, Mexico City time. */
export const ACCUMULATION_CRON = { expression: "0 9 * * 1,4", timezone: "America/Mexico_City" } as const;

const FEED_TTL = 180; // every feed call
const EVENTS_TTL = 3600; // top events without odds: the feed rotates event ids often
const ACCUMULATED_TTL = 604_800; // 7 days, matches maxDaysAhead
const CLIENT_CACHE_TTL = 3600;

export interface TopEventsPipelineOptions {
  feed: OddsFeedClient;
  store: SportsCacheStore;
  /** Prefix of every key, e.g. `sports:<vendor>:`. */
  keyPrefix: string;
  /** Without it the hot games are the first events in priority order. */
  complete?: Complete;
  leagues?: readonly PriorityLeague[];
  now?: () => Date;
  onError?: (message: string, error: unknown) => void;
}

export interface AccumulationStats {
  expired: number;
  existing: number;
  candidates: number;
  newlySelected: number;
  total: number;
}

export interface AccumulationMeta {
  lastUpdated?: string | null;
  earliestGame?: string | null;
  latestGame?: string | null;
  message: string;
}

export interface TopEventsResult {
  total: number;
  leaguesSearched: string;
  leaguesFailed: string[];
  days: number;
  events: UpcomingEvent[];
  byLeague: Record<string, UpcomingEvent[]>;
  hotGames?: HotGame[];
  _cache: { cached: boolean; ttl: number; ttlHours: number; ttlMinutes: number };
}

const dedupe = (events: UpcomingEvent[]) => {
  const seen = new Set<string>();
  return events.filter((e) => {
    const key = `${e.event_id || e.name || "unknown"}:${e.start_time || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const normalize = (text: string | undefined) => (text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const dropOdds = ({ odds: _odds, ...game }: HotGame): HotGame => game;
const timeOf = (iso: string | undefined) => new Date(iso || 0).getTime();

export function createTopEventsPipeline(options: TopEventsPipelineOptions) {
  const { feed, store, keyPrefix, complete } = options;
  const leagues = options.leagues ?? PRIORITY_LEAGUES;
  const now = options.now ?? (() => new Date());
  const onError = options.onError ?? ((message, error) => console.error(`[top-events] ${message}`, error));

  const key = (name: string) => `${keyPrefix}${name}`;
  const ACCUMULATED_KEY = key("hot-games:accumulated");
  const CLIENT_KEY = key("hot-games:client-cache");

  /** One feed call, kept 180 s like laneta-server's feed cache; a cache outage is a miss. */
  async function cachedFeed(operation: string, params: Record<string, string>): Promise<Raw> {
    const cacheKey = key(`feed:${operation}:${JSON.stringify(params)}`);
    const hit = await store.getJson<Raw>(cacheKey);
    if (hit) return { ...hit, _cache: { cached: true } };
    const data = await feed.request(operation, params);
    void store.setJson(cacheKey, data, FEED_TTL).catch((error) => onError(`cache write failed for ${operation}`, error));
    return { ...data, _cache: { cached: false } };
  }

  const fetchOdds: FetchOdds = (eventId, marketType) =>
    cachedFeed("get_all_markets_for_event", { lang: "en", ev_id: eventId, mkt_sort: marketType });
  const leagueEvents = (leagueId: string) => cachedFeed("get_events_for_type", { lang: "en", sb_type_id: leagueId });
  const enrich = <G extends Pick<HotGame, "event_id" | "sport_code">>(games: readonly G[]) => enrichHotGamesWithOdds(games, fetchOdds, onError);

  /**
   * Upcoming events of every priority league within `days`, and (with `ai`) the hot
   * games. The answer is stored without odds for an hour; odds are fetched fresh.
   */
  async function fetchTopEvents(days: number, ai: boolean, odds: boolean): Promise<TopEventsResult> {
    const cacheKey = key(`top-events:days:${days}:ai:${ai}:odds:false`);
    const cached = await store.getJson<Omit<TopEventsResult, "_cache">>(cacheKey);
    if (cached) {
      const ttl = Math.max(0, await store.ttl(cacheKey));
      const result: TopEventsResult = { ...cached, _cache: { cached: true, ttl, ttlHours: Math.floor(ttl / 3600), ttlMinutes: Math.floor((ttl % 3600) / 60) } };
      if (odds && cached.hotGames?.length) result.hotGames = await enrich(await refreshEventIds(cached.hotGames));
      return result;
    }

    const answers = await mapLimited(
      leagues,
      LEAGUE_CONCURRENCY,
      (league) =>
        leagueEvents(league.leagueId).then(
          (data) => ({ league, data }),
          (error) => {
            onError(`could not fetch ${league.name} (${league.leagueId})`, error);
            return { league, data: null };
          },
        ),
    );

    const byLeague: Record<string, UpcomingEvent[]> = {};
    const leaguesFailed: string[] = [];
    let all: UpcomingEvent[] = [];
    for (const { league, data } of answers) {
      const label = `${league.name} (${league.sportCode})`;
      if (!data) {
        byLeague[label] = [];
        leaguesFailed.push(label);
        continue;
      }
      const events = extractUpcomingEvents(data, league.sportCode, days, leagues, now());
      byLeague[label] = events;
      all.push(...events);
    }
    all = dedupe(all).sort((a, b) => a.priority - b.priority || timeOf(a.start_time) - timeOf(b.start_time));

    const base = { total: all.length, leaguesSearched: leagues.map((l) => `${l.name} (${l.sportCode})`).join(", "), leaguesFailed, days, events: all, byLeague };
    let result: Omit<TopEventsResult, "_cache"> = base;
    if (ai) {
      const picked = complete ? await rankHotGames(all, complete, undefined, onError) : fallbackPick(all);
      result = { ...base, hotGames: odds ? await enrich(picked) : picked };
    }

    // Stored without odds; written in the background.
    const stored = result.hotGames ? { ...result, hotGames: result.hotGames.map(dropOdds) } : result;
    void store.setJson(cacheKey, stored, EVENTS_TTL).catch((error) => onError("cache write failed for top events", error));
    return { ...result, _cache: { cached: false, ttl: EVENTS_TTL, ttlHours: 1, ttlMinutes: 0 } };
  }

  const fallbackPick = (events: UpcomingEvent[], max = 5): HotGame[] =>
    events.slice(0, max).map((e, i) => ({
      event_name: e.name,
      event_id: e.event_id,
      event_start_time: e.start_time,
      league_name: e.league_name,
      sport_code: e.sport_code,
      rank: i + 1,
      excitement_score: 50,
      reason: "AI analysis unavailable - showing upcoming matches",
    }));

  /**
   * The feed rotates event ids, so a stored game's id may be stale: match it by
   * normalized name against fresh events of the same sports and take the new id.
   */
  async function refreshEventIds<G extends HotGame>(games: readonly G[]): Promise<G[]> {
    if (games.length === 0) return [];
    const sportCodes = new Set(games.map((g) => g.sport_code).filter(Boolean));
    const relevant = leagues.filter((l) => sportCodes.has(l.sportCode));
    if (relevant.length === 0) return [...games];

    const settled = await mapLimited(relevant, LEAGUE_CONCURRENCY, (l) =>
      leagueEvents(l.leagueId).then(
        (d) => ({ status: "fulfilled" as const, value: extractUpcomingEvents(d, l.sportCode, 7, leagues, now()) }),
        () => ({ status: "rejected" as const }),
      ),
    );
    const fresh = new Map<string, UpcomingEvent>();
    for (const r of settled) if (r.status === "fulfilled") for (const e of r.value) fresh.set(normalize(e.name), e);

    return games.map((game) => {
      const match = fresh.get(normalize(game.event_name));
      if (!match || String(match.event_id) === String(game.event_id)) return game;
      return { ...game, event_id: match.event_id, event_start_time: match.start_time || game.event_start_time, _id_refreshed: true };
    });
  }

  const accumulated = async (): Promise<HotGame[]> => (await store.getJson<HotGame[]>(ACCUMULATED_KEY)) ?? [];
  const saveAccumulated = (games: HotGame[]) => store.setJson(ACCUMULATED_KEY, games, ACCUMULATED_TTL);

  /** Drops accumulated games whose day has passed. */
  async function cleanupExpiredHotGames(): Promise<{ removed: number; remaining: number }> {
    const games = await accumulated();
    const today = new Date(now());
    today.setHours(0, 0, 0, 0);
    const active = games.filter((g) => {
      const day = new Date(g.event_start_time);
      day.setHours(0, 0, 0, 0);
      return day >= today;
    });
    if (active.length !== games.length) await saveAccumulated(active);
    return { removed: games.length - active.length, remaining: active.length };
  }

  /** Adds games not already accumulated (by event id). */
  async function addToAccumulatedHotGames(games: HotGame[]): Promise<{ added: number; total: number; addedGames: HotGame[] }> {
    const existing = await accumulated();
    if (games.length === 0) return { added: 0, total: existing.length, addedGames: [] };
    const known = new Set(existing.map((g) => String(g.event_id)));
    const fresh = games.filter((g) => !known.has(String(g.event_id)));
    if (fresh.length === 0) return { added: 0, total: existing.length, addedGames: [] };
    const combined = [...existing, ...fresh];
    await saveAccumulated(combined);
    return { added: fresh.length, total: combined.length, addedGames: fresh };
  }

  const metadataOf = (games: HotGame[]) => {
    const sorted = [...games].sort((a, b) => timeOf(a.event_start_time) - timeOf(b.event_start_time));
    return { count: games.length, earliestGame: sorted[0]?.event_start_time ?? null, latestGame: sorted.at(-1)?.event_start_time ?? null };
  };

  /**
   * The games the scheduler picked days ahead, not yet started, with fresh ids and
   * (with `refreshOdds`) fresh odds, soonest first.
   */
  async function getAccumulatedHotGames(refreshOdds = true): Promise<{ hotGames: HotGame[]; hotGamesCount: number; _accumulation: AccumulationMeta }> {
    let games = (await accumulated()).filter((g) => new Date(g.event_start_time) > now());
    if (games.length === 0) {
      return { hotGames: [], hotGamesCount: 0, _accumulation: { lastUpdated: null, message: "No accumulated games. Scheduler will populate on next run." } };
    }
    games = await refreshEventIds(games);
    if (refreshOdds) games = await enrich(games);
    const meta = metadataOf(games);
    const sorted = [...games].sort((a, b) => timeOf(a.event_start_time) - timeOf(b.event_start_time));
    const lastUpdated = games.reduce<string | null>((latest, g) => (!g.selected_at ? latest : !latest || timeOf(g.selected_at) > timeOf(latest) ? g.selected_at : latest), null);
    return {
      hotGames: sorted,
      hotGamesCount: sorted.length,
      _accumulation: { lastUpdated, earliestGame: meta.earliestGame, latestGame: meta.latestGame, message: `${sorted.length} games accumulated, selected 2+ days before event` },
    };
  }

  /**
   * One scheduler run: drop expired games, find events 3-7 days out that aren't
   * accumulated yet, have the model pick the best 10, enrich them with odds and
   * add them. `onNewGames` gets the games that were really new (the hot-game alert).
   */
  async function runAccumulation(onNewGames?: (games: HotGame[]) => Promise<void>): Promise<AccumulationStats> {
    const { minDaysAhead, maxDaysAhead, newSelectionsPerRun } = ACCUMULATION_CONFIG;
    const stats: AccumulationStats = { expired: 0, existing: 0, candidates: 0, newlySelected: 0, total: 0 };

    stats.expired = (await cleanupExpiredHotGames()).removed;
    const existing = await accumulated();
    stats.existing = stats.total = existing.length;
    const known = new Set(existing.map((g) => String(g.event_id)));

    const upcoming = await fetchTopEvents(maxDaysAhead, false, false);
    const candidates = upcoming.events.filter((e) => isWithinDayRange(e.start_time, minDaysAhead, maxDaysAhead, now()) && !known.has(String(e.event_id)));
    stats.candidates = candidates.length;
    if (candidates.length === 0) return stats;

    const picked = complete ? await rankHotGames(candidates, complete, newSelectionsPerRun, onError) : fallbackPick(candidates, newSelectionsPerRun);
    if (picked.length === 0) return stats;

    const selectedAt = now().toISOString();
    const withOdds = (await enrich(picked)).map((g) => ({ ...g, selected_at: selectedAt }));
    const added = await addToAccumulatedHotGames(withOdds);
    stats.newlySelected = added.added;
    stats.total = added.total;
    if (added.addedGames.length > 0 && onNewGames) {
      try {
        await onNewGames(added.addedGames);
      } catch (error) {
        onError("hot-game alert failed", error);
      }
    }
    return stats;
  }

  /**
   * The whole `/api/top-events` answer (laneta-server topEventsResponseBuilder): hot
   * games from the client cache, else the accumulated ones, else an instant AI pick.
   */
  async function buildTopEventsResponse({ days, odds, ai }: { days: number; odds: boolean; ai: boolean }) {
    let hotGames: HotGame[] = [];
    let accumulation: AccumulationMeta | null = null;
    let fallbackUsed = false;

    const cachedHot = await store.getJson<{ hotGames: HotGame[]; _accumulation: AccumulationMeta | null }>(CLIENT_KEY);
    if (cachedHot) {
      hotGames = cachedHot.hotGames;
      accumulation = cachedHot._accumulation;
    } else {
      let acc: Awaited<ReturnType<typeof getAccumulatedHotGames>> | null = null;
      try {
        acc = await getAccumulatedHotGames(odds);
      } catch (error) {
        onError("could not read the accumulated hot games", error);
      }
      if (acc && acc.hotGamesCount > 0) {
        hotGames = acc.hotGames;
        accumulation = acc._accumulation;
      } else {
        try {
          const instant = await fetchTopEvents(days, ai, odds);
          if (instant.hotGames?.length) {
            hotGames = instant.hotGames;
            fallbackUsed = true;
          }
        } catch (error) {
          onError("could not pick instant hot games", error);
        }
      }
      if (hotGames.length > 0) void store.setJson(CLIENT_KEY, { hotGames, _accumulation: accumulation }, CLIENT_CACHE_TTL).catch((error) => onError("cache write failed for hot games", error));
    }

    try {
      const { _cache, ...events } = await fetchTopEvents(days, false, false);
      return { success: true as const, ...events, hotGames, hotGamesCount: hotGames.length, _accumulation: accumulation ?? { message: "Accumulation unavailable" }, cache: _cache, fallbackUsed };
    } catch (error) {
      onError("could not fetch event metadata", error);
    }
    return { success: true as const, hotGames, hotGamesCount: hotGames.length, _accumulation: accumulation ?? { message: "Accumulation unavailable" }, cache: null, fallbackUsed };
  }

  return { fetchTopEvents, refreshEventIds, getAccumulatedHotGames, cleanupExpiredHotGames, addToAccumulatedHotGames, runAccumulation, buildTopEventsResponse };
}

export type TopEventsPipeline = ReturnType<typeof createTopEventsPipeline>;

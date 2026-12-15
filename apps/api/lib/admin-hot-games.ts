import { legacySchedulerStatus, type LegacySchedulerStatus } from "@laneta/core/admin-ops";

/**
 * Admin view of the hot games, from laneta-server routes/admin.js `GET /hot-games`.
 * The accumulated list now comes from the sports service (its `hotGames` in
 * /api/top-events), with the service's field names: `id`, `name`, `league`,
 * `sport` ("football"), `start_time`, `excitement_score`, `selected_at`. Each game
 * also carries laneta-server's names, which the admin app's Hot Games page reads:
 * `event_id`, `league_name`, `sport_code` (the service's sport, e.g. "football",
 * not the old "FOOT") and `event_start_time`.
 */

type HotGame = Record<string, unknown>;

export interface HotGameListQuery {
  search?: string;
  sport?: string;
  page: number;
  limit: number;
}

export const HOT_GAMES_DEFAULT_LIMIT = 20;
export const HOT_GAMES_MAX_LIMIT = 100;

/** `search`, `sport`, `page` (min 1) and `limit` (default 20, 1-100), read like laneta-server did. */
export function parseHotGameQuery(url: URL): HotGameListQuery {
  const query = url.searchParams;
  const page = Number.parseInt(query.get("page") ?? "", 10);
  const limit = Number.parseInt(query.get("limit") ?? "", 10);
  return {
    search: query.get("search")?.trim() || undefined,
    sport: query.get("sport")?.trim() || undefined,
    page: Math.max(1, page || 1),
    limit: Math.min(HOT_GAMES_MAX_LIMIT, Math.max(1, limit || HOT_GAMES_DEFAULT_LIMIT)),
  };
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** The game with laneta-server's field names added (the service's own are kept). */
export function withLegacyHotGameFields(game: HotGame): HotGame {
  return {
    ...game,
    event_id: game.event_id ?? game.id ?? null,
    league_name: game.league_name ?? game.league ?? null,
    sport_code: game.sport_code ?? game.sport ?? null,
    event_start_time: game.event_start_time ?? game.start_time ?? null,
  };
}
const score = (game: HotGame) => Number(game.excitement_score) || 0;

function metadataOf(games: HotGame[]) {
  const dated = games
    .map((game) => text(game.start_time))
    .filter((start) => !Number.isNaN(new Date(start).getTime()))
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  return { count: games.length, earliestGame: dated[0] ?? null, latestGame: dated.at(-1) ?? null };
}

/**
 * Filters (name or league contains `search`, case-insensitive; `sport` equals the
 * game's sport, case-insensitive), sorts by excitement score (highest first),
 * pages, and adds the sports for the filter dropdown (from the unfiltered list).
 * `scheduler`: the worker's hot-game-alerts job in laneta-server's getStatus() shape
 * (isActive, isRunning, lastExecution, schedule: the admin app reads isRunning to
 * disable its trigger button), plus `accumulation`, the sports service's `_accumulation`
 * info (the accumulation runs there).
 */
export function listHotGames(body: Record<string, unknown>, query: HotGameListQuery, alerts: LegacySchedulerStatus = legacySchedulerStatus(null, "hot-game-alerts")) {
  const all = (Array.isArray(body.hotGames) ? body.hotGames : []).filter(
    (game): game is HotGame => !!game && typeof game === "object",
  );
  let games = all;

  if (query.search) {
    const needle = query.search.toLowerCase();
    games = games.filter((game) => text(game.name).toLowerCase().includes(needle) || text(game.league).toLowerCase().includes(needle));
  }
  if (query.sport) {
    const sport = query.sport.toLowerCase();
    games = games.filter((game) => text(game.sport).toLowerCase() === sport);
  }
  games = [...games].sort((a, b) => score(b) - score(a));

  const total = games.length;
  return {
    hotGames: games.slice((query.page - 1) * query.limit, query.page * query.limit).map(withLegacyHotGameFields),
    metadata: metadataOf(games),
    scheduler: { ...alerts, accumulation: body._accumulation ?? null },
    total,
    page: query.page,
    limit: query.limit,
    totalPages: Math.ceil(total / query.limit),
    sports: [...new Set(all.map((game) => text(game.sport)).filter(Boolean))],
  };
}

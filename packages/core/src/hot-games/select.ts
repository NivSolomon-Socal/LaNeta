import type { HotGameForEmail } from "../email/hot-game-alert";

// Which hot games are new enough to alert on, from laneta-server
// services/scheduler/topEventsScheduler.js (ACCUMULATION_CONFIG) and
// services/topEvents/isWithinNextDays.js (isWithinDayRange).

export type HotGame = HotGameForEmail;

/** laneta-server's ACCUMULATION_CONFIG: games 3-7 days out, at most 10 new ones per run. */
export const HOT_GAME_MIN_DAYS_AHEAD = 3;
export const HOT_GAME_MAX_DAYS_AHEAD = 7;
export const HOT_GAME_NEW_PER_RUN = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whole calendar days from today to the game's day (0 = today, 1 = tomorrow), in UTC,
 * as laneta-server computed it on its UTC servers. NaN for an unreadable start time.
 */
export function daysUntil(startTime: string, now: Date): number {
  const start = new Date(startTime);
  if (Number.isNaN(start.getTime())) return Number.NaN;
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.floor((day(start) - day(now)) / DAY_MS);
}

export interface SelectOptions {
  now: Date;
  minDaysAhead?: number;
  maxDaysAhead?: number;
  limit?: number;
}

/**
 * Hot games not alerted yet that start 3-7 calendar days from now, highest
 * excitement score first, at most 10. Games without an id or name are skipped.
 */
export function selectNewHotGames(games: HotGame[], alreadyAlerted: ReadonlySet<string>, options: SelectOptions): HotGame[] {
  const min = options.minDaysAhead ?? HOT_GAME_MIN_DAYS_AHEAD;
  const max = options.maxDaysAhead ?? HOT_GAME_MAX_DAYS_AHEAD;
  const limit = options.limit ?? HOT_GAME_NEW_PER_RUN;
  const seen = new Set<string>();
  return games
    .filter((game) => {
      if (!game.id || !game.name || alreadyAlerted.has(game.id) || seen.has(game.id)) return false;
      seen.add(game.id);
      const days = daysUntil(game.start_time, options.now);
      return days >= min && days <= max;
    })
    .sort((a, b) => (Number(b.excitement_score) || 0) - (Number(a.excitement_score) || 0))
    .slice(0, limit);
}

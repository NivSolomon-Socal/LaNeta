/**
 * Which leagues "top events" covers and their order (laneta-server utils/sportsCodes.js),
 * and the market type that carries a sport's main odds (enrichHotGamesWithOdds.js).
 */
export interface PriorityLeague {
  /** Lower is more important. */
  priority: number;
  name: string;
  /** The feed's id for the league (`sb_type_id`). */
  leagueId: string;
  sportCode: string;
}

export const PRIORITY_LEAGUES: readonly PriorityLeague[] = [
  { priority: 1, name: "Liga mx", leagueId: "19329", sportCode: "FOOT" },
  { priority: 2, name: "Champions League", leagueId: "19161", sportCode: "FOOT" },
  { priority: 3, name: "NFL", leagueId: "1611", sportCode: "AMFO" },
  { priority: 4, name: "World Cup", leagueId: "296772", sportCode: "FOOT" },
  { priority: 5, name: "La Liga", leagueId: "19160", sportCode: "FOOT" },
  { priority: 6, name: "Premier League", leagueId: "19157", sportCode: "FOOT" },
  { priority: 7, name: "Serie A", leagueId: "19159", sportCode: "FOOT" },
  { priority: 8, name: "NBA", leagueId: "19172", sportCode: "BASK" },
  { priority: 9, name: "MLB", leagueId: "19248", sportCode: "BASE" },
];

const MARKET_TYPE_BY_SPORT: Record<string, string> = {
  FOOT: "MRES", // match result
  BASK: "H2HT", // head to head
  BASE: "HHTT", // money line
  TENN: "HTOH", // head to head
  AMFO: "H2HT", // head to head
  POLI: "MRES",
  ESPS: "MRES",
  BOXI: "MREP",
};

/** The market type with a sport's main odds; match result when unknown. */
export const mainMarketType = (sportCode: string | undefined): string => MARKET_TYPE_BY_SPORT[sportCode ?? ""] ?? "MRES";

/** Priority of a league within a sport; 999 (lowest) when it isn't a priority league. */
export function leaguePriority(leagues: readonly PriorityLeague[], sportCode: string, leagueId: string | undefined): number {
  return leagues.find((l) => l.sportCode === sportCode && l.leagueId === leagueId)?.priority ?? 999;
}

import { mainMarketType } from "../top-events/leagues";
import type { UpcomingEvent } from "../top-events/extract";
import type { GameOdds, HotGame } from "../top-events/hot-game";
import type { NeutralEvent, NeutralEventMarkets, NeutralHotGame, NeutralMarket } from "../neutral";
import type { Raw } from "./client";

/**
 * Maps what the pipeline and the feed produce (laneta-server's names and raw XML
 * shapes) to the neutral format the sports service answers in (see ../neutral).
 * Fields the feed doesn't carry are derived or null; each is marked.
 */

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

/** The sports service's name for a feed sport code (football, american_football, basketball ...). */
const SPORT_NAMES: Record<string, string> = {
  FOOT: "football",
  AMFO: "american_football",
  BASK: "basketball",
  TENN: "tennis",
  BASE: "baseball",
  ESPS: "esports",
  BOXI: "boxing",
  POLI: "politics",
};
export const sportName = (code: string | undefined): string => (code ? (SPORT_NAMES[code] ?? code.toLowerCase()) : "unknown");

/** "Liga mx" -> "liga_mx" (derived: the feed has no league key). */
export const leagueKey = (name: string | undefined): string => (name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "unknown";

/** Replaces the feed's sport codes in labels like "Liga mx (FOOT)" with the service's names ("Liga mx (football)"). */
export const relabel = (label: string): string => label.replace(/\(([A-Z0-9]{3,5})\)/g, (_, code: string) => `(${sportName(code)})`);

export function toNeutralEvent(event: UpcomingEvent): NeutralEvent {
  return {
    id: String(event.event_id),
    name: event.name,
    league: event.league_name ?? "",
    sport: sportName(event.sport_code),
    start_time: event.start_time,
    league_key: leagueKey(event.league_name),
    region: null, // the feed's league list carries no country
    priority: event.priority,
    is_womens: event.is_womens,
  };
}

export function toNeutralHotGame(game: HotGame & { odds?: GameOdds }): NeutralHotGame {
  const odds = game.odds;
  const markets = odds?.available
    ? odds.markets.map((m) => ({
        id: String(m.market_id),
        type: "match_result",
        name: m.name,
        selections: m.selections.map((s) => ({ id: s.bet_ref, name: s.name, odds: Number.parseFloat(s.dec_prc), win_probability: s.win_probability })),
      }))
    : [];
  return {
    id: String(game.event_id),
    name: game.event_name,
    start_time: game.event_start_time,
    sport: sportName(game.sport_code),
    league: game.league_name ?? "",
    league_key: leagueKey(game.league_name),
    region: null,
    rank: game.rank,
    excitement_score: game.excitement_score,
    reason: game.reason,
    ...(game.recommended_bet && { recommended_bet: game.recommended_bet }),
    ...(game.bet_reasoning && { bet_reasoning: game.bet_reasoning }),
    selected_at: game.selected_at ?? null,
    odds_available: markets.length > 0,
    markets,
  };
}

/** Teams of an event from its name ("Home v Away" or "Away @ Home"); the feed gives no team ids here. */
export function teamsOf(name: string): NeutralEventMarkets["teams"] {
  const parts = name.split(/\s+(?:v|vs\.?|@)\s+/i);
  if (parts.length !== 2) return [];
  const [first, second] = parts as [string, string];
  const ordered = / @ /.test(name) ? [second, first] : [first, second]; // the service lists the home team first
  return ordered.map((n) => ({ id: null, name: n.trim(), short_name: n.trim() }));
}

/**
 * The feed's markets of one event as neutral markets. The sport's main market
 * (laneta-server's `mainMarketType`) is "match_result": the first market of that type
 * with selections, the same one the odds watchlist compares (`extractSelections` in
 * packages/core). `group` is the feed's `mkt_sort`; `order` its display order; `line`
 * the handicap/total value.
 */
export function toNeutralMarkets(rawMarkets: Raw[], sportCode: string | undefined): NeutralMarket[] {
  const main = mainMarketType(sportCode);
  let mainSeen = false;
  return rawMarkets.map((m): NeutralMarket => {
    const selections = arr<Raw>(m.Seln || m.Sel);
    const isMain = !mainSeen && (m.mkt_sort || "") === main && selections.length > 0;
    if (isMain) mainSeen = true;
    const line = m.hcp ?? selections.find((s) => s.hcp)?.hcp ?? null;
    return {
      id: String(m.mkt_id || m.id),
      type: isMain ? "match_result" : "other",
      name: m.name || m.des || "",
      group: m.mkt_sort || "",
      order: Number.parseInt(m.disporder ?? m.disp_order ?? "", 10) || 0,
      line: line === null ? null : String(line),
      selections: selections.map((s) => ({
        id: s.Price?.bet_ref ?? s.id ?? null,
        name: s.name || s.des || "",
        odds: Number.parseFloat(s.Price?.dec_prc ?? "") || 0,
        team_id: null, // not in the feed's market answer
      })),
    };
  });
}

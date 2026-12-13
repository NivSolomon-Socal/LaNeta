/**
 * The neutral format: what the La Neta sports service answers for top events and
 * an event's markets (recorded from real responses, see odds-feed/__fixtures__),
 * and so what every consumer reads (the worker's hot-game alerts, the admin hot
 * games, the client). Any provider must answer in it; `neutralProblems` checks a
 * body against it and is run over the service fixtures and the direct provider's
 * output in the tests.
 */

export interface NeutralEvent {
  id: string;
  name: string;
  league: string;
  sport: string;
  start_time: string;
  league_key: string;
  region: string | null;
  priority: number;
  is_womens: boolean;
}

export interface NeutralHotGameSelection {
  id: string | null;
  name: string;
  odds: number;
  win_probability: number | null;
}

export interface NeutralHotGame {
  id: string;
  name: string;
  start_time: string;
  sport: string;
  league: string;
  league_key: string;
  region: string | null;
  rank: number;
  excitement_score: number;
  reason: string;
  recommended_bet?: string;
  bet_reasoning?: string;
  selected_at?: string | null;
  odds_available: boolean;
  markets: { id: string; type: string; name: string; selections: NeutralHotGameSelection[] }[];
}

export interface NeutralSelection {
  id: string | null;
  name: string;
  odds: number;
  team_id: string | null;
}

export interface NeutralMarket {
  id: string;
  /** "match_result" for the sport's main market, "other" for the rest. */
  type: "match_result" | "other";
  name: string;
  /** The feed's market sort code (MRES, H2HT, HCTG ...). */
  group: string;
  order: number;
  /** Signed handicap or total line ("+2.5"), when the market has one. */
  line: string | null;
  selections: NeutralSelection[];
}

export interface NeutralEventMarkets {
  id: string;
  name: string;
  start_time: string;
  sport: string;
  league: string;
  league_key: string;
  region: string | null;
  is_live: boolean;
  teams: { id: string | null; name: string; short_name: string }[];
  markets: NeutralMarket[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown) => typeof v === "string" && v.length > 0;
const isStrOrNull = (v: unknown) => v === null || typeof v === "string";
const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);

function check(problems: string[], where: string, value: unknown, fields: Record<string, (v: unknown) => boolean>) {
  if (!isObj(value)) return problems.push(`${where}: not an object`);
  for (const [field, ok] of Object.entries(fields)) if (!(field in value) || !ok(value[field])) problems.push(`${where}.${field}: ${JSON.stringify(value[field])}`);
}

const EVENT: Record<string, (v: unknown) => boolean> = {
  id: isStr, name: isStr, league: isStr, sport: isStr, start_time: isStr, league_key: isStr, region: isStrOrNull, priority: isNum, is_womens: (v) => typeof v === "boolean",
};
const HOT_GAME: Record<string, (v: unknown) => boolean> = {
  id: isStr, name: isStr, start_time: isStr, sport: isStr, league: isStr, league_key: isStr, region: isStrOrNull,
  rank: isNum, excitement_score: isNum, reason: isStr, odds_available: (v) => typeof v === "boolean", markets: Array.isArray,
};
const MARKET: Record<string, (v: unknown) => boolean> = {
  id: isStr, type: (v) => v === "match_result" || v === "other", name: isStr, group: isStr, order: isNum, line: isStrOrNull, selections: Array.isArray,
};
const SELECTION: Record<string, (v: unknown) => boolean> = { id: isStrOrNull, name: isStr, odds: isNum, team_id: isStrOrNull };
const HOT_SELECTION: Record<string, (v: unknown) => boolean> = { id: isStrOrNull, name: isStr, odds: isNum, win_probability: (v) => v === null || isNum(v) };

/** What is wrong with a top-events body (empty when it is in the neutral format). */
export function topEventsProblems(body: unknown): string[] {
  const problems: string[] = [];
  if (!isObj(body)) return ["body: not an object"];
  if (body.success !== true) problems.push("success");
  if (!isNum(body.total)) problems.push("total");
  if (typeof body.leaguesSearched !== "string") problems.push("leaguesSearched");
  if (!isNum(body.leaguesFailed)) problems.push("leaguesFailed (a count)");
  if (!isNum(body.days)) problems.push("days");
  if (!isNum(body.hotGamesCount)) problems.push("hotGamesCount");
  if (!isObj(body._accumulation)) problems.push("_accumulation");
  if (typeof body.fallbackUsed !== "boolean") problems.push("fallbackUsed");
  for (const [i, e] of (Array.isArray(body.events) ? body.events : []).entries()) check(problems, `events[${i}]`, e, EVENT);
  if (!Array.isArray(body.events)) problems.push("events");
  if (!isObj(body.byLeague)) problems.push("byLeague");
  else for (const [league, events] of Object.entries(body.byLeague)) for (const [i, e] of (Array.isArray(events) ? events : []).entries()) check(problems, `byLeague[${league}][${i}]`, e, EVENT);
  if (!Array.isArray(body.hotGames)) problems.push("hotGames");
  else
    for (const [i, g] of body.hotGames.entries()) {
      check(problems, `hotGames[${i}]`, g, HOT_GAME);
      for (const [j, m] of (isObj(g) && Array.isArray(g.markets) ? g.markets : []).entries()) {
        check(problems, `hotGames[${i}].markets[${j}]`, m, { id: isStr, type: isStr, name: isStr, selections: Array.isArray });
        for (const [k, s] of (isObj(m) && Array.isArray(m.selections) ? m.selections : []).entries()) check(problems, `hotGames[${i}].markets[${j}].selections[${k}]`, s, HOT_SELECTION);
      }
    }
  return problems;
}

/** What is wrong with an event-markets body (empty when it is in the neutral format). */
export function eventMarketsProblems(body: unknown): string[] {
  const problems: string[] = [];
  const event = isObj(body) && isObj(body.data) ? body.data.event : undefined;
  if (!isObj(event)) return ["data.event: missing"];
  check(problems, "event", event, {
    id: isStr, name: isStr, start_time: isStr, sport: isStr, league: isStr, league_key: isStr, region: isStrOrNull, is_live: (v) => typeof v === "boolean", teams: Array.isArray, markets: Array.isArray,
  });
  for (const [i, t] of (Array.isArray(event.teams) ? event.teams : []).entries()) check(problems, `teams[${i}]`, t, { id: isStrOrNull, name: isStr, short_name: isStr });
  for (const [i, m] of (Array.isArray(event.markets) ? event.markets : []).entries()) {
    check(problems, `markets[${i}]`, m, MARKET);
    for (const [j, s] of (isObj(m) && Array.isArray(m.selections) ? m.selections : []).entries()) check(problems, `markets[${i}].selections[${j}]`, s, SELECTION);
  }
  return problems;
}

import type { Event, MarketOdds, SportType } from '@/types'
import { formatOdds } from '@/lib/utils'
import { parseFeedTime } from '@/lib/feed-time'

/**
 * Reads the API's sports format ("neutral" format of the La Neta sports service,
 * see packages/sports/src/neutral.ts) for top events and an event's markets, and turns
 * it into the shapes the screens already use. laneta-server sent the raw odds feed
 * (Sport.SBClass...) and its own top-events names (event_id, league_name, sport_code);
 * apps/api doesn't.
 */

// ---- The API's format (subset the client reads) ----

export interface NeutralSelection {
  /** The feed's bet_ref: what Caliente's bet slip link needs. */
  id: string | null
  name: string
  odds: number
}

export interface NeutralMarket {
  id: string
  type: 'match_result' | 'other' | string
  name: string
  /** Market group code (laneta-server's mkt_sort: MRES, HCTG ...). Top events don't send it. */
  group?: string
  order?: number
  /** Handicap or total line ("+2.5"). */
  line?: string | null
  selections: NeutralSelection[]
}

/** An entry of `hotGames` or `events` in GET /api/top-events. */
export interface NeutralGame {
  id: string
  name: string
  start_time: string
  sport: string
  league: string
  league_key?: string
  priority?: number
  rank?: number
  markets?: NeutralMarket[]
}

/** `data.event` of GET /api/sports/event/:id/markets. */
export interface NeutralEventMarkets {
  id: string
  name: string
  start_time: string
  sport: string
  league: string
  region: string | null
  is_live: boolean
  /** Home team first. */
  teams: { id: string | null; name: string; short_name: string }[]
  markets: NeutralMarket[]
}

// ---- Sports ----

/** Sports service name → laneta-server's feed code (same table as @laneta/sports odds-feed/neutral.ts). */
const SPORT_CODES: Record<string, string> = {
  football: 'FOOT',
  american_football: 'AMFO',
  basketball: 'BASK',
  tennis: 'TENN',
  baseball: 'BASE',
  boxing: 'BOXI',
}

const SPORT_TYPES: Record<string, SportType> = {
  football: 'futbol',
  american_football: 'americano',
  basketball: 'basketball',
  tennis: 'tennis',
  baseball: 'baseball',
  boxing: 'box',
}

/** "football" → "FOOT"; an unknown sport → its name upper-cased. */
export const neutralSportToCode = (sport: string): string => SPORT_CODES[sport] ?? sport.toUpperCase()

/** "football" → "futbol"; an unknown sport → null. */
export const neutralSportToSportType = (sport: string): SportType | null => SPORT_TYPES[sport] ?? null

// ---- Teams ----

/** Home and away from an event name: "Home v Away" or "Away @ Home" (the sports service's order). */
export function teamsFromName(name: string): { home: string; away: string } {
  const parts = name.split(/\s+(?:v|vs\.?|@)\s+/i)
  if (parts.length === 2) {
    const [first, second] = parts.map((p) => p.trim()) as [string, string]
    return / @ /.test(name) ? { home: second, away: first } : { home: first, away: second }
  }
  const dash = name.split(/\s+-\s+/)
  if (dash.length === 2) return { home: dash[0]!.trim(), away: dash[1]!.trim() }
  return { home: name || 'Equipo Local', away: 'Equipo Visitante' }
}

// ---- Top events (dashboard) ----

const isDraw = (name: string) => /^(draw|empate|x)$/i.test(name.trim())

/** The sport's main market ("match_result"), else the first one. */
export const mainMarket = (markets: NeutralMarket[] | undefined): NeutralMarket | undefined =>
  markets?.find((m) => m.type === 'match_result') ?? markets?.[0]

/**
 * A hot game or plain event of GET /api/top-events → the app's Event. Its main market
 * becomes the 1x2 odds: the draw by name, home and away by team name, else by position.
 * Null for an entry without an id or for a sport the app doesn't show.
 */
export function hotGameToEvent(game: NeutralGame): Event | null {
  if (!game?.id) return null
  const sport = neutralSportToSportType(game.sport)
  if (!sport) return null
  const { home, away } = teamsFromName(game.name)

  const markets: MarketOdds[] = []
  const main = mainMarket(game.markets)
  if (main && main.selections.length > 0) {
    const outcomes: MarketOdds['outcomes'] = {}
    const sels = main.selections
    sels.forEach((sel, index) => {
      let key: 'home' | 'draw' | 'away'
      if (isDraw(sel.name)) key = 'draw'
      else if (sel.name === home) key = 'home'
      else if (sel.name === away) key = 'away'
      else key = index === 0 ? 'home' : index === sels.length - 1 ? 'away' : 'draw'
      outcomes[key] = {
        name: sel.name,
        odds: {
          caliente: {
            value: sel.odds,
            movement: 'stable',
            lastUpdated: new Date(),
            isBest: true,
            betRef: sel.id ?? undefined,
          },
        },
      }
    })
    markets.push({ marketId: '1x2', marketName: main.name || 'Match Result', outcomes })
  }

  return {
    id: game.id,
    sport,
    league: {
      id: game.league_key || game.league.toLowerCase().replace(/\s+/g, '-'),
      name: game.league,
      shortName: game.league,
      country: 'International',
      priority: game.priority ?? game.rank ?? 1,
    },
    homeTeam: { id: '0', name: home, shortName: home },
    awayTeam: { id: '1', name: away, shortName: away },
    startTime: parseFeedTime(game.start_time),
    status: 'scheduled',
    markets,
    isFeatured: true,
  }
}

// ---- Event page ----

/** The event as the event page shows it (the shape it had with laneta-server). */
export interface ParsedEvent {
  ev_id: string
  name: string
  homeTeam: string
  awayTeam: string
  start_time: string
  league: string
  competition: string
  isLive: boolean
  mkt_count: number
  sportCode: string
}

/** A market as the event page shows it (laneta-server's raw-feed field names). */
export interface ParsedMarket {
  mkt_id: string
  name: string
  mkt_sort: string
  mkt_sort_name: string
  status: string
  disporder: string
  handicap?: string
  Seln: Array<{
    seln_id: string
    name: string
    status: string
    hcap_value?: string
    Price: { dec_prc: string; frac_prc: string; us_prc: string; bet_ref: string }
  }>
}

/**
 * The page reads `start_time` with `new Date()`, which takes a zone-less time as local
 * time. Hand it an ISO string in UTC instead (unparseable values stay as they are).
 */
function feedTimeToIso(value: string): string {
  const date = parseFeedTime(value)
  return Number.isNaN(date.getTime()) ? value : date.toISOString()
}

/**
 * `data.event` of GET /api/sports/event/:id/markets → what the event page renders.
 * Markets are sorted by `order`; fractional and American odds are computed from the
 * decimal odds (the API sends decimal only). The API only returns open markets, so
 * every market and selection is active ("A").
 */
export function toEventPageData(event: NeutralEventMarkets): { event: ParsedEvent; markets: ParsedMarket[] } {
  const names = teamsFromName(event.name)
  const home = event.teams[0]?.name || names.home
  const away = event.teams[1]?.name || names.away

  const markets: ParsedMarket[] = [...event.markets]
    .filter((m) => m.selections.length > 0)
    .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999))
    .map((m) => ({
      mkt_id: m.id,
      name: m.name,
      mkt_sort: m.group || m.type,
      mkt_sort_name: '',
      status: 'A',
      disporder: String(m.order ?? 9999),
      ...(m.line ? { handicap: m.line } : {}),
      Seln: m.selections.map((s) => ({
        seln_id: s.id ?? '',
        name: s.name,
        status: 'A',
        ...(m.line ? { hcap_value: m.line } : {}),
        Price: {
          dec_prc: s.odds.toFixed(2),
          frac_prc: formatOdds(s.odds, 'fractional'),
          us_prc: formatOdds(s.odds, 'american'),
          bet_ref: s.id ?? '',
        },
      })),
    }))

  return {
    event: {
      ev_id: event.id,
      name: event.name,
      homeTeam: home,
      awayTeam: away,
      start_time: feedTimeToIso(event.start_time),
      league: event.league,
      competition: event.region || event.league,
      isLive: event.is_live,
      mkt_count: markets.length,
      sportCode: neutralSportToCode(event.sport),
    },
    markets,
  }
}

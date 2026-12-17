import type {
  CalienteApiResponse,
  CalienteEventsResponse,
  CalienteEvent,
  CalienteMarket,
  CalienteSelection,
  CalienteSBClass,
  CalienteSBType,
  CalienteSportCode,
} from '@/types/caliente'
import type { Event, Team, League, MarketOdds, OddsValue, SportType } from '@/types'
import { hotGameToEvent, type NeutralGame } from '@/lib/sports-format'
import { parseFeedTime } from '@/lib/feed-time'

// Use local API proxy to avoid CORS issues
// The API routes in /app/api/ proxy requests to the Caliente server
const CALIENTE_API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002' // Server-side: direct call

// Sport code mapping: Caliente -> Laneta
const SPORT_CODE_MAP: Record<CalienteSportCode, SportType> = {
  FOOT: 'futbol',
  AMFO: 'americano',
  BASK: 'basketball',
  TENN: 'tennis',
  BOXI: 'box',
  BASE: 'baseball'
}

// Reverse mapping: Laneta -> Caliente
const LANETA_TO_CALIENTE: Record<SportType, CalienteSportCode> = {
  futbol: 'FOOT',
  americano: 'AMFO',
  basketball: 'BASK',
  tennis: 'TENN',
  box: 'BOXI',
  baseball: 'BASE',
}

/**
 * Fetch events for a specific sport
 */
async function fetchEventsBySport(
  sportCode: CalienteSportCode
): Promise<CalienteEventsResponse | null> {
  try {
    const response = await fetch(`${CALIENTE_API_URL}/api/sports/${sportCode}`, {
      cache: 'no-store',
    })

    if (!response.ok) {
      console.error(`Failed to fetch events for ${sportCode}:`, response.statusText)
      return null
    }

    const data: CalienteApiResponse<CalienteEventsResponse> = await response.json()
    return data.success ? data.data : null
  } catch (error) {
    console.error(`Error fetching events for ${sportCode}:`, error)
    return null
  }
}

/**
 * Fetch events for a laneta sport type
 */
export async function fetchEventsForSport(sport: SportType): Promise<Event[]> {
  const sportCode = LANETA_TO_CALIENTE[sport]
  if (!sportCode) {
    console.warn(`No Caliente mapping for sport: ${sport}`)
    return []
  }

  const data = await fetchEventsBySport(sportCode)
  if (!data?.Sport) return []

  return transformEventsResponse(data, sport)
}

/**
 * Fetch events with odds for a specific sport
 * Uses match-markets endpoint for better odds data
 */
export async function fetchEventsWithOdds(sport: SportType): Promise<Event[]> {
  const sportCode = LANETA_TO_CALIENTE[sport]
  if (!sportCode) {
    console.warn(`No Caliente mapping for sport: ${sport}`)
    return []
  }

  try {
    // Market type mapping per sport
    const marketTypeMap: Record<string, string> = {
      futbol: 'MRES',
      basketball: 'H2HT',
      tennis: 'HTOH',
      americano: 'H2HT',
      box: 'MREP',
      baseball: 'HHTT',
    }
    const mktSort = marketTypeMap[sport] || 'MRES'
    const response = await fetch(
      `${CALIENTE_API_URL}/api/sports/match-markets/${sportCode}?mktSort=${mktSort}`,
      { cache: 'no-store' }
    )

    if (!response.ok) {
      // Fallback to regular events
      return fetchEventsForSport(sport)
    }

    const data = await response.json()
    if (!data.success || !data.data?.Sport) {
      return fetchEventsForSport(sport)
    }

    return transformEventsWithOdds(data.data, sport)
  } catch (error) {
    console.error(`Error fetching events with odds for ${sport}:`, error)
    return fetchEventsForSport(sport)
  }
}

/**
 * Transform events response that includes odds from match-markets endpoint
 */
function transformEventsWithOdds(data: any, sport: SportType): Event[] {
  const events: Event[] = []
  const sportData = data.Sport

  if (!sportData?.SBClass) return events

  const sbClasses = Array.isArray(sportData.SBClass) ? sportData.SBClass : [sportData.SBClass]

  sbClasses.forEach((sbClass: any) => {
    if (!sbClass.SBType) return

    const sbTypes = Array.isArray(sbClass.SBType) ? sbClass.SBType : [sbClass.SBType]

    sbTypes.forEach((sbType: any) => {
      if (!sbType.Ev) return

      const evArray = Array.isArray(sbType.Ev) ? sbType.Ev : [sbType.Ev]

      evArray.forEach((ev: any) => {
        const event = transformEventWithOdds(ev, sport, sbClass.name, sbType.name)
        if (event) events.push(event)
      })
    })
  })

  return events
}

/**
 * Transform single event with inline odds
 */
function transformEventWithOdds(
  ev: any,
  sport: SportType,
  competition: string,
  leagueName: string
): Event | null {
  try {
    const { homeTeam, awayTeam } = parseTeams(ev)

    const league: League = {
      id: leagueName.toLowerCase().replace(/\s+/g, '-'),
      name: leagueName,
      shortName: leagueName.split(' - ').pop() || leagueName,
      country: competition,
      priority: 1,
    }

    const isLive = ev.inplay_now === 'Y' || ev.status === 'I'
    const status = isLive ? 'live' : 'scheduled'

    // Transform markets/odds
    const markets = ev.Mkt ? transformMarkets(ev.Mkt) : []

    return {
      id: ev.ev_id,
      sport,
      league,
      homeTeam,
      awayTeam,
      startTime: parseFeedTime(ev.start_time),
      status,
      markets,
      isFeatured: false,
    }
  } catch (error) {
    console.error('Error transforming event with odds:', error)
    return null
  }
}

/**
 * Fetch odds for a specific event with market sort filter
 */
export async function fetchOddsForEvent(
  eventId: string,
  mktSort: string = 'MRES'
): Promise<CalienteMarket[] | null> {
  try {
    const response = await fetch(
      `${CALIENTE_API_URL}/api/sports/event/${eventId}/odds?mktSort=${mktSort}`,
      { cache: 'no-store' }
    )

    if (!response.ok) {
      console.error(`Failed to fetch odds for event ${eventId}:`, response.statusText)
      return null
    }

    const data = await response.json()
    if (!data.success || !data.data?.Sport?.SBClass?.SBType?.Ev?.Mkt) {
      return null
    }

    const markets = data.data.Sport.SBClass.SBType.Ev.Mkt
    return Array.isArray(markets) ? markets : [markets]
  } catch (error) {
    console.error(`Error fetching odds for event ${eventId}:`, error)
    return null
  }
}

/**
 * Fetch top/featured events with odds
 * Response is cached server-side — most requests return near-instantly from cache
 */
export async function fetchTopEvents(days: number = 7): Promise<Event[]> {
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 30000) // 30 second timeout (server refreshes odds via external API)

    const response = await fetch(
      `${CALIENTE_API_URL}/api/top-events?days=${days}&odds=true`,
      {
        cache: 'no-store',
        signal: controller.signal,
      }
    )

    clearTimeout(timeoutId)

    if (!response.ok) {
      console.warn('Top events endpoint returned error, using fallback')
      return []
    }

    const data = await response.json()

    // Prefer hotGames (has odds from scheduler)
    const hotGames = data.hotGames && data.hotGames.length > 0 ? data.hotGames : null
    const events = data.events || []

    if (hotGames && hotGames.length > 0) {
      // hotGames already have odds - fast path
      return hotGames.map((game: NeutralGame) => hotGameToEvent(game)).filter((e: Event | null): e is Event => e !== null)
    }

    // No hotGames - just return transformed events without fetching individual odds
    // This keeps the response fast. Odds will be fetched on-demand when opening modal.
    return events
      .slice(0, 10) // Limit to 10 events for carousel
      .map((event: NeutralGame) => hotGameToEvent(event))
      .filter((e: Event | null): e is Event => e !== null)

  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      console.warn('Top events fetch timed out - will use fallback from regular events')
    } else {
      console.warn('Top events fetch failed - will use fallback:', error)
    }
    return []
  }
}

// ============ TRANSFORM FUNCTIONS ============

/**
 * Transform Caliente events response to laneta Event format
 */
function transformEventsResponse(data: CalienteEventsResponse, sport: SportType): Event[] {
  const events: Event[] = []
  const sportData = data.Sport

  if (!sportData?.SBClass) return events

  // Ensure SBClass is array
  const sbClasses = Array.isArray(sportData.SBClass)
    ? sportData.SBClass
    : [sportData.SBClass]

  sbClasses.forEach((sbClass: CalienteSBClass) => {
    if (!sbClass.SBType) return

    // Ensure SBType is array
    const sbTypes = Array.isArray(sbClass.SBType) ? sbClass.SBType : [sbClass.SBType]

    sbTypes.forEach((sbType: CalienteSBType) => {
      if (!sbType.Ev) return

      // Ensure Ev is array
      const evArray = Array.isArray(sbType.Ev) ? sbType.Ev : [sbType.Ev]

      evArray.forEach((ev: CalienteEvent) => {
        const event = transformCalienteEvent(ev, sport, sbClass.name, sbType.name)
        if (event) events.push(event)
      })
    })
  })

  return events
}

/**
 * Transform a single Caliente event to laneta Event format
 */
function transformCalienteEvent(
  ev: CalienteEvent,
  sport: SportType,
  competition: string,
  leagueName: string
): Event | null {
  try {
    const { homeTeam, awayTeam } = parseTeams(ev)

    const league: League = {
      id: leagueName.toLowerCase().replace(/\s+/g, '-'),
      name: leagueName,
      shortName: leagueName.split(' - ').pop() || leagueName,
      country: competition,
      priority: 1,
    }

    const isLive = ev.inplay_now === 'Y' || ev.status === 'I'
    const status = isLive ? 'live' : ev.status === 'S' ? 'scheduled' : 'scheduled'

    // Transform markets if available
    const markets = ev.Mkt ? transformMarkets(ev.Mkt) : []

    return {
      id: ev.ev_id,
      sport,
      league,
      homeTeam,
      awayTeam,
      startTime: parseFeedTime(ev.start_time),
      status,
      markets,
      isFeatured: false,
    }
  } catch (error) {
    console.error('Error transforming event:', error)
    return null
  }
}

/**
 * Parse teams from Caliente event
 */
function parseTeams(ev: CalienteEvent): { homeTeam: Team; awayTeam: Team } {
  let homeName = 'Home'
  let awayName = 'Away'
  let homeShortName = ''
  let awayShortName = ''
  let homeId = '0'
  let awayId = '1'

  if (ev.Teams?.Team) {
    const teams = Array.isArray(ev.Teams.Team) ? ev.Teams.Team : [ev.Teams.Team]
    const home = teams.find((t) => t.team_order === '0')
    const away = teams.find((t) => t.team_order === '1')

    if (home) {
      homeName = home.name
      homeShortName = home.short_name
      homeId = home.team_id
    }
    if (away) {
      awayName = away.name
      awayShortName = away.short_name
      awayId = away.team_id
    }
  } else {
    // Try to extract names from market selections (P1/P2)
    const mkts = ev.Mkt ? (Array.isArray(ev.Mkt) ? ev.Mkt : [ev.Mkt]) : []
    const mainMkt = mkts[0]
    if (mainMkt?.Seln) {
      const selns = Array.isArray(mainMkt.Seln) ? mainMkt.Seln : [mainMkt.Seln]
      const p1 = selns.find((s) => s.seln_sort === 'P1' || s.disporder === '0')
      const p2 = selns.find((s) => s.seln_sort === 'P2' || s.disporder === '1')
      if (p1?.name) homeName = p1.name
      if (p2?.name) awayName = p2.name
    }

    // Fallback: parse from event name for individual sports
    if (homeName === 'Home' && ev.name) {
      const parts = ev.name.split(/\s+v\s+|\s+vs\s+|\s+-\s+/i)
      if (parts.length >= 2) {
        homeName = parts[0].trim()
        awayName = parts[1].trim()
      }
    }
  }

  return {
    homeTeam: {
      id: homeId,
      name: homeName,
      shortName: homeShortName || homeName,
    },
    awayTeam: {
      id: awayId,
      name: awayName,
      shortName: awayShortName || awayName,
    },
  }
}

/**
 * Transform Caliente markets to laneta MarketOdds format
 * Maps to standard 1x2 format: home, draw, away
 */
function transformMarkets(markets: CalienteMarket | CalienteMarket[]): MarketOdds[] {
  const mktArray = Array.isArray(markets) ? markets : [markets]

  // Find main market based on sport-specific market types
  const validMarketTypes = ['MRES', 'H2HT', 'HTOH', 'MREP', 'OUTR']
  const mainMarket = mktArray.find((m) => validMarketTypes.includes(m.mkt_sort)) || mktArray[0]
  if (!mainMarket?.Seln) return []

  const selections = Array.isArray(mainMarket.Seln) ? mainMarket.Seln : [mainMarket.Seln]

  // Map selections to standard home/draw/away outcomes
  const outcomes: MarketOdds['outcomes'] = {}

  selections.forEach((seln: CalienteSelection) => {
    if (!seln.Price) return

    const oddsValue: OddsValue = {
      value: parseFloat(seln.Price.dec_prc) || 0,
      movement: 'stable',
      lastUpdated: new Date(seln.Price.last_change || Date.now()),
      isBest: true, // Caliente is only provider for now
      betRef: seln.Price.bet_ref || undefined,
    }

    // Map by seln_sort:
    // Football (MRES): H = home, A = away, D = draw
    // Basketball/Tennis/Americano (H2HT/HTOH): P1 = home, P2 = away
    // Boxing (MREP): H = home, A = away, D = draw
    let outcomeKey: string
    if (seln.seln_sort === 'H' || seln.seln_sort === 'P1') {
      outcomeKey = 'home'
    } else if (seln.seln_sort === 'A' || seln.seln_sort === 'P2') {
      outcomeKey = 'away'
    } else if (seln.seln_sort === 'D') {
      outcomeKey = 'draw'
    } else {
      // Fallback: check name for draw
      const nameLower = seln.name.toLowerCase()
      if (nameLower.includes('draw') || nameLower.includes('empate')) {
        outcomeKey = 'draw'
      } else {
        // First non-draw is home, second is away
        outcomeKey = outcomes['home'] ? 'away' : 'home'
      }
    }

    outcomes[outcomeKey] = {
      name: seln.name,
      odds: {
        caliente: oddsValue,
      },
    }
  })

  return [
    {
      marketId: '1x2',
      marketName: '1X2',
      outcomes,
    },
  ]
}

// Export sport code utilities
export { SPORT_CODE_MAP, LANETA_TO_CALIENTE }
export type { CalienteSportCode }

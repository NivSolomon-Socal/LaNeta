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
      startTime: new Date(ev.start_time),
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
 * Fetch markets/odds for a specific event
 */
export async function fetchMarketsForEvent(
  eventId: string
): Promise<CalienteMarket[] | null> {
  try {
    const response = await fetch(`${CALIENTE_API_URL}/api/sports/event/${eventId}/markets`, {
      cache: 'no-store',
    })

    if (!response.ok) {
      console.error(`Failed to fetch markets for event ${eventId}:`, response.statusText)
      return null
    }

    const data = await response.json()
    if (!data.success || !data.data?.Sport?.SBClass?.SBType?.Ev?.Mkt) {
      return null
    }

    const markets = data.data.Sport.SBClass.SBType.Ev.Mkt
    return Array.isArray(markets) ? markets : [markets]
  } catch (error) {
    console.error(`Error fetching markets for event ${eventId}:`, error)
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
      return hotGames.map((game: any) => transformHotGameToEvent(game)).filter(Boolean)
    }

    // No hotGames - just return transformed events without fetching individual odds
    // This keeps the response fast. Odds will be fetched on-demand when opening modal.
    return events
      .slice(0, 10) // Limit to 10 events for carousel
      .map((event: any) => transformHotGameToEvent(event))
      .filter(Boolean) as Event[]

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
      startTime: new Date(ev.start_time),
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

/**
 * Transform event from top-events endpoint to Event format
 * API returns: { sport_code, name, start_time, event_id, sb_type_id, priority, league_name, is_womens, odds? }
 */
function transformHotGameToEvent(game: any): Event | null {
  if (!game?.event_id) return null

  const name = game.name || game.event_name || ''
  const { homeTeam, awayTeam } = parseEventName(name)

  // Map sport code to laneta sport type
  const sportCode = game.sport_code as CalienteSportCode
  const sport: SportType = SPORT_CODE_MAP[sportCode] || 'futbol'

  // Extract odds if available (from enriched response)
  const markets: MarketOdds[] = []
  if (game.odds?.markets && Array.isArray(game.odds.markets)) {
    game.odds.markets.forEach((market: any) => {
      const outcomes: MarketOdds['outcomes'] = {}

      const selections = market.selections || []
      selections.forEach((sel: any, index: number) => {
        const oddsValue: OddsValue = {
          value: parseFloat(sel.dec_prc) || 0,
          movement: 'stable',
          lastUpdated: new Date(),
          isBest: true,
          betRef: sel.bet_ref ?? (sel.Price?.bet_ref) ?? undefined,
        }

        // Try to map by name or position
        let outcomeKey: string
        const selName = (sel.name || '').toLowerCase()
        if (selName.includes('draw') || selName.includes('empate')) {
          outcomeKey = 'draw'
        } else if (index === 0) {
          outcomeKey = 'home'
        } else if (index === 2 || (index === 1 && selections.length === 2)) {
          outcomeKey = 'away'
        } else {
          outcomeKey = 'draw'
        }

        outcomes[outcomeKey] = {
          name: sel.name || '',
          odds: { caliente: oddsValue },
        }
      })

      markets.push({
        marketId: '1x2',
        marketName: market.name || 'Match Result',
        outcomes,
      })
    })
  }

  return {
    id: game.event_id,
    sport,
    league: {
      id: (game.league_name || 'featured').toLowerCase().replace(/\s+/g, '-'),
      name: game.league_name || 'Featured',
      shortName: game.league_name || 'Featured',
      country: 'International',
      priority: game.priority || 1,
    },
    homeTeam,
    awayTeam,
    startTime: new Date(game.start_time || game.event_start_time || Date.now()),
    status: 'scheduled',
    markets,
    isFeatured: true,
  }
}

/**
 * Parse home and away teams from event name string
 */
function parseEventName(name: string): { homeTeam: Team; awayTeam: Team } {
  let homeName = 'Home'
  let awayName = 'Away'

  // Try different separators
  const separators = [' v ', ' vs ', ' V ', ' VS ', ' @ ', ' - ']

  for (const sep of separators) {
    if (name.includes(sep)) {
      const parts = name.split(sep)
      if (parts.length >= 2) {
        homeName = parts[0].trim()
        awayName = parts[1].trim()
        break
      }
    }
  }

  return {
    homeTeam: { id: '0', name: homeName, shortName: homeName },
    awayTeam: { id: '1', name: awayName, shortName: awayName },
  }
}

/**
 * Fetch ALL markets with odds for a specific event (no market type filter).
 * Used by the event detail page to display every available market.
 *
 * @param eventId - Caliente event ID
 * @param search  - Optional search string to filter markets by name (min 2 chars, server-side)
 * @returns Parsed event info with all markets, or null on failure
 */
export async function fetchAllMarketsForEvent(
  eventId: string,
  search?: string
): Promise<{
  eventName: string
  eventId: string
  markets: Array<{
    mkt_id: string
    name: string
    mkt_sort: string
    mkt_sort_name: string
    status: string
    disporder: string
    selections: Array<{
      seln_id: string
      name: string
      status: string
      dec_prc?: string
      frac_prc?: string
      us_prc?: string
      bet_ref?: string
      hcap_value?: string
    }>
  }>
} | null> {
  try {
    const params = new URLSearchParams()
    if (search && search.trim().length >= 2) {
      params.set('search', search.trim())
    }

    const queryString = params.toString()
    const url = `/api/sports/event/${eventId}/markets${queryString ? `?${queryString}` : ''}`

    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) return null

    const json = await response.json()
    if (!json.success || !json.data?.Sport) return null

    // Navigate the nested XML-to-JSON structure
    const sport = json.data.Sport
    const sbClasses = Array.isArray(sport.SBClass) ? sport.SBClass : [sport.SBClass]

    let eventName = ''
    const markets: Array<{
      mkt_id: string
      name: string
      mkt_sort: string
      mkt_sort_name: string
      status: string
      disporder: string
      selections: Array<{
        seln_id: string
        name: string
        status: string
        dec_prc?: string
        frac_prc?: string
        us_prc?: string
        bet_ref?: string
        hcap_value?: string
      }>
    }> = []

    for (const sbClass of sbClasses) {
      if (!sbClass?.SBType) continue
      const sbTypes = Array.isArray(sbClass.SBType) ? sbClass.SBType : [sbClass.SBType]

      for (const sbType of sbTypes) {
        if (!sbType?.Ev) continue
        const events = Array.isArray(sbType.Ev) ? sbType.Ev : [sbType.Ev]

        for (const ev of events) {
          if (!ev) continue
          eventName = ev.name || eventName

          if (!ev.Mkt) continue
          const mkts = Array.isArray(ev.Mkt) ? ev.Mkt : [ev.Mkt]

          for (const mkt of mkts) {
            if (!mkt) continue

            const selections: typeof markets[0]['selections'] = []

            if (mkt.Seln) {
              const selns = Array.isArray(mkt.Seln) ? mkt.Seln : [mkt.Seln]
              for (const seln of selns) {
                if (!seln) continue
                selections.push({
                  seln_id: seln.seln_id || '',
                  name: seln.name || '',
                  status: seln.status || '',
                  dec_prc: seln.Price?.dec_prc,
                  frac_prc: seln.Price?.frac_prc,
                  us_prc: seln.Price?.us_prc,
                  bet_ref: seln.Price?.bet_ref,
                  hcap_value: seln.hcap_value,
                })
              }
            }

            markets.push({
              mkt_id: mkt.mkt_id || '',
              name: mkt.name || '',
              mkt_sort: mkt.mkt_sort || '',
              mkt_sort_name: mkt.mkt_sort_name || '',
              status: mkt.status || '',
              disporder: mkt.disporder || '0',
              selections,
            })
          }
        }
      }
    }

    // Sort by display order
    markets.sort((a, b) => parseInt(a.disporder) - parseInt(b.disporder))

    return { eventName, eventId, markets }
  } catch (error) {
    console.error(`Error fetching all markets for event ${eventId}:`, error)
    return null
  }
}

// Export sport code utilities
export { SPORT_CODE_MAP, LANETA_TO_CALIENTE }
export type { CalienteSportCode }

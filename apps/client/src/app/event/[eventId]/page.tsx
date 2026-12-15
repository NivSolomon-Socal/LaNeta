import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import EventMarketsClient from './event-markets-client'

const CALIENTE_API_URL =
  process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

interface ParsedEvent {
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

interface ParsedMarket {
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

function parseEventMarketsResponse(data: any): {
  event: ParsedEvent
  markets: ParsedMarket[]
} | null {
  if (!data?.Sport?.SBClass) return null

  const sport = data.Sport
  const sbClasses = Array.isArray(sport.SBClass)
    ? sport.SBClass
    : [sport.SBClass]

  for (const sbClass of sbClasses) {
    if (!sbClass.SBType) continue
    const sbTypes = Array.isArray(sbClass.SBType)
      ? sbClass.SBType
      : [sbClass.SBType]

    for (const sbType of sbTypes) {
      if (!sbType.Ev) continue
      const events = Array.isArray(sbType.Ev) ? sbType.Ev : [sbType.Ev]
      const event = events[0]
      if (!event) continue

      // Parse teams
      let homeTeam: string
      let awayTeam: string

      if (event.Teams?.Team) {
        const teams = Array.isArray(event.Teams.Team)
          ? event.Teams.Team
          : [event.Teams.Team]
        homeTeam =
          teams.find((t: any) => t.team_order === '0')?.name ||
          teams[0]?.name ||
          'Equipo Local'
        awayTeam =
          teams.find((t: any) => t.team_order === '1')?.name ||
          teams[1]?.name ||
          'Equipo Visitante'
      } else {
        const name = event.name || ''
        let parts = name.split(/\s*-\s*/)
        if (parts.length < 2 || parts[0].length < 2) {
          parts = name.split(/\s+(?:vs?\.?|v)\s+/i)
        }
        if (parts.length >= 2) {
          homeTeam = parts[0].trim()
          awayTeam = parts.slice(1).join('-').trim()
        } else {
          homeTeam = name || 'Jugador 1'
          awayTeam = 'Jugador 2'
        }
      }

      // Normalize markets
      let markets: ParsedMarket[] = []
      if (event.Mkt) {
        const mkts = Array.isArray(event.Mkt) ? event.Mkt : [event.Mkt]
        markets = mkts
          .filter((m: any) => m.Seln)
          .map((mkt: any) => ({
            ...mkt,
            Seln: Array.isArray(mkt.Seln) ? mkt.Seln : [mkt.Seln],
          }))
      }

      markets.sort(
        (a, b) => parseInt(a.disporder || '0') - parseInt(b.disporder || '0')
      )

      return {
        event: {
          ev_id: event.ev_id,
          name: event.name,
          homeTeam,
          awayTeam,
          start_time: event.start_time,
          league: sbType.name,
          competition: sbClass.name,
          isLive: event.inplay_now === 'Y' || event.status === 'I',
          mkt_count: parseInt(event.mkt_count) || 0,
          sportCode: sport.sport_code || '',
        },
        markets,
      }
    }
  }

  return null
}

async function getEventMarkets(eventId: string, search?: string) {
  try {
    const searchParam = search ? `?search=${encodeURIComponent(search)}` : ''
    const res = await fetch(
      `${CALIENTE_API_URL}/api/sports/event/${eventId}/markets${searchParam}`,
      { next: { revalidate: 180 } }
    )

    if (!res.ok) return null
    const json = await res.json()
    if (!json.success || !json.data) return null

    return parseEventMarketsResponse(json.data)
  } catch (error: any) {
    console.error('[SSR] Error fetching event markets:', error.message)
    return null
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ eventId: string }>
}): Promise<Metadata> {
  const { eventId } = await params
  const parsed = await getEventMarkets(eventId)

  if (!parsed) {
    return {
      title: 'Evento no encontrado | LaNeta',
      description: 'El evento que buscas no está disponible.',
    }
  }

  const { event, markets } = parsed
  return {
    title: `${event.homeTeam} vs ${event.awayTeam} - Mercados | LaNeta`,
    description: `${event.name} - ${event.league}. ${markets.length} mercados disponibles.`,
  }
}

export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>
  searchParams: Promise<{ search?: string }>
}) {
  const { eventId } = await params
  const { search } = await searchParams
  const parsed = await getEventMarkets(eventId, search)

  if (!parsed) {
    notFound()
  }

  return (
    <EventMarketsClient
      event={parsed.event}
      markets={parsed.markets}
      initialSearch={search || ''}
    />
  )
}

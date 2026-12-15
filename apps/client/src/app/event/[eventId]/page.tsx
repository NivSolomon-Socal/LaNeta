import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import EventMarketsClient from './event-markets-client'
import { toEventPageData, type NeutralEventMarkets } from '@/lib/sports-format'

const CALIENTE_API_URL =
  process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

async function getEventMarkets(eventId: string, search?: string) {
  try {
    const searchParam = search ? `?search=${encodeURIComponent(search)}` : ''
    const res = await fetch(
      `${CALIENTE_API_URL}/api/sports/event/${eventId}/markets${searchParam}`,
      { next: { revalidate: 180 } }
    )

    if (!res.ok) return null
    const json = await res.json()
    const event: NeutralEventMarkets | undefined = json?.success ? json.data?.event : undefined
    if (!event) return null

    return toEventPageData(event)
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

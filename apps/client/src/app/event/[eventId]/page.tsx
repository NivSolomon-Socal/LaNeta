import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import EventMarketsClient from './event-markets-client'
import { loadEventMarkets } from '@/lib/event-markets-fetch'

const CALIENTE_API_URL =
  process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

function getEventMarkets(eventId: string, search?: string) {
  const searchParam = search ? `?search=${encodeURIComponent(search)}` : ''
  return loadEventMarkets(
    `${CALIENTE_API_URL}/api/sports/event/${eventId}/markets${searchParam}`,
    fetch,
    { next: { revalidate: 180 } }
  )
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ eventId: string }>
}): Promise<Metadata> {
  const { eventId } = await params
  const result = await getEventMarkets(eventId)

  if (result.status === 'error') {
    return {
      title: 'Error temporal | LaNeta',
      description: 'No pudimos cargar el evento. Intenta de nuevo.',
    }
  }

  if (result.status === 'not_found') {
    return {
      title: 'Evento no encontrado | LaNeta',
      description: 'El evento que buscas no está disponible.',
    }
  }

  const { event, markets } = result.data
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
  const result = await getEventMarkets(eventId, search)

  if (result.status === 'not_found') {
    notFound()
  }

  if (result.status === 'error') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-text-primary font-bold">No pudimos cargar este evento</p>
        <p className="text-text-muted text-sm">
          Hubo un problema temporal. Intenta de nuevo en unos segundos.
        </p>
        <a
          href={`/event/${encodeURIComponent(eventId)}${search ? `?search=${encodeURIComponent(search)}` : ''}`}
          className="underline text-green-400 text-sm"
        >
          Reintentar
        </a>
      </div>
    )
  }

  return (
    <EventMarketsClient
      event={result.data.event}
      markets={result.data.markets}
      initialSearch={search || ''}
    />
  )
}

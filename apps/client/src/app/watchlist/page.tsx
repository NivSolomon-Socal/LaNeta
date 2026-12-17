'use client'

export const dynamic = 'force-dynamic'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { useWatchlist } from '@/contexts/WatchlistContext'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { Header } from '@/components/organisms/Header'
import { BottomNav } from '@/components/organisms/BottomNav'
import { cn } from '@/lib/utils'
import { Eye, Trash2, ArrowLeft, ExternalLink } from 'lucide-react'
import Link from 'next/link'

const SPORT_ICONS: Record<string, string> = {
  FOOT: '\u26BD',
  BASK: '\uD83C\uDFC0',
  BASE: '\u26BE',
  TENN: '\uD83C\uDFBE',
  AMFO: '\uD83C\uDFC8',
  BOXI: '\uD83E\uDD4A',
}

export default function WatchlistPage() {
  const router = useRouter()
  const { isSignedIn } = useAuth()
  const { items, loading, removeWatch, refetch } = useWatchlist()
  const { navigateTo, pageReady } = useNavigationLoader()

  useEffect(() => {
    pageReady()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isSignedIn) refetch()
  }, [isSignedIn]) // eslint-disable-line react-hooks/exhaustive-deps

  // Group items by event
  const groupedByEvent = items.reduce<Record<string, typeof items>>((acc, item) => {
    if (!acc[item.eventId]) acc[item.eventId] = []
    acc[item.eventId].push(item)
    return acc
  }, {})

  return (
    <div className="min-h-screen bg-bg-primary flex flex-col">
      <Header />

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-6 pb-24 md:pb-8">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => router.back()}
            className="p-2 rounded-xl bg-bg-secondary border border-border hover:bg-bg-tertiary transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-text-secondary" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
              <Eye className="w-5 h-5 text-accent-primary" />
              Mis Cuotas
            </h1>
            <p className="text-sm text-text-tertiary">
              {items.length === 0 ? 'Sin cuotas en seguimiento' : `${items.length} cuotas en seguimiento`}
            </p>
          </div>
        </div>

        {/* Empty state */}
        {!loading && items.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="w-16 h-16 rounded-2xl bg-bg-secondary border border-border flex items-center justify-center mb-4">
              <Eye className="w-8 h-8 text-text-tertiary opacity-40" />
            </div>
            <h2 className="text-lg font-semibold text-text-primary mb-2">
              No tienes cuotas en seguimiento
            </h2>
            <p className="text-sm text-text-tertiary max-w-sm mb-6">
              Toca el icono del ojo en cualquier cuota para empezar a seguir los movimientos de las cuotas.
            </p>
            <button
              onClick={() => navigateTo('/futbol')}
              className="px-4 py-2 bg-accent-primary/15 text-accent-primary rounded-xl text-sm font-medium hover:bg-accent-primary/25 transition-colors"
            >
              Explorar eventos
            </button>
          </div>
        )}

        {/* Loading */}
        {loading && items.length === 0 && (
          <div className="space-y-4">
            {[1, 2, 3].map(i => (
              <div key={i} className="h-24 bg-bg-secondary rounded-xl animate-pulse" />
            ))}
          </div>
        )}

        {/* Watchlist items grouped by event */}
        <div className="space-y-4">
          {Object.entries(groupedByEvent).map(([eventId, eventItems]) => {
            const firstItem = eventItems[0]
            const sportIcon = SPORT_ICONS[firstItem.sportCode] || '\u26BD'
            const startDate = new Date(firstItem.startTime)
            const isUpcoming = startDate > new Date()

            return (
              <div
                key={eventId}
                className="bg-bg-secondary rounded-xl border border-border overflow-hidden"
              >
                {/* Event header */}
                <div className="px-4 py-3 border-b border-border/50 flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-lg">{sportIcon}</span>
                    <div className="min-w-0">
                      <Link
                        href={`/event/${eventId}`}
                        className="text-sm font-medium text-text-primary hover:text-accent-primary transition-colors truncate block"
                      >
                        {firstItem.eventName}
                      </Link>
                      <p className="text-xs text-text-tertiary">
                        {isUpcoming
                          ? startDate.toLocaleDateString('es-MX', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                          : 'Evento finalizado'
                        }
                      </p>
                    </div>
                  </div>
                  <Link
                    href={`/event/${eventId}`}
                    className="p-1.5 rounded-lg hover:bg-bg-tertiary transition-colors shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-text-tertiary" />
                  </Link>
                </div>

                {/* Selections */}
                <div className="divide-y divide-border/30">
                  {eventItems.map(item => (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-text-primary truncate">
                          {item.selectionName}
                        </p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-xs text-text-tertiary">
                            Cuota inicial: <span className="font-mono text-text-secondary">{item.initialOdds.toFixed(2)}</span>
                          </span>
                          {item.targetOdds && (
                            <span className="text-xs text-accent-primary">
                              Objetivo: <span className="font-mono">{item.targetOdds.toFixed(2)}</span>
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => removeWatch(item.eventId, item.selectionName)}
                        className="p-2 rounded-lg hover:bg-red-500/10 text-text-tertiary hover:text-red-400 transition-colors shrink-0"
                        title="Eliminar"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </main>

      <BottomNav />
    </div>
  )
}

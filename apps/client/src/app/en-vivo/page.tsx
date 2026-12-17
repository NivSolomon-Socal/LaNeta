'use client'

import { useState, useMemo, useEffect } from 'react'
import Link from 'next/link'
import { Header } from '@/components/organisms/Header'
import { Footer } from '@/components/organisms/Footer'
import { BottomNav } from '@/components/organisms/BottomNav'
import { EventCard } from '@/components/organisms/EventCard'
import { OddsComparisonModal } from '@/components/organisms/OddsComparisonModal'
import { EventCardSkeleton } from '@/components/atoms/Skeleton'
import { Spinner } from '@/components/atoms/Spinner'
import { useAllSportsEventsWithOdds } from '@/hooks/useCaliente'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { getSportConfig, sports } from '@/config/sports'
import { providers } from '@/config/providers'
import { cn } from '@/lib/utils'
import { ChevronLeft, Radio, RefreshCw } from 'lucide-react'
import type { SportType, Event } from '@/types'

export default function EnVivoPage() {
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [selectedSport, setSelectedSport] = useState<SportType | null>(null)

  const { pageReady } = useNavigationLoader()
  const { events: allEvents, loading, error, refetch } = useAllSportsEventsWithOdds()

  useEffect(() => {
    if (!loading) pageReady()
  }, [loading, pageReady])

  // Filter only live events
  const liveEvents = useMemo(() => allEvents.filter(e => e.status === 'live'), [allEvents])

  // Group by sport for counts
  const sportCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    liveEvents.forEach(e => {
      counts[e.sport] = (counts[e.sport] || 0) + 1
    })
    return counts
  }, [liveEvents])

  // Filter by selected sport
  const filteredEvents = useMemo(() => {
    if (!selectedSport) return liveEvents
    return liveEvents.filter(e => e.sport === selectedSport)
  }, [liveEvents, selectedSport])

  // Group filtered events by sport for display
  const eventsBySport = useMemo(() => {
    const grouped: Record<string, Event[]> = {}
    filteredEvents.forEach(e => {
      if (!grouped[e.sport]) grouped[e.sport] = []
      grouped[e.sport].push(e)
    })
    return grouped
  }, [filteredEvents])

  const handleEventClick = (event: Event) => {
    setSelectedEvent(event)
    setIsModalOpen(true)
  }

  const handleCloseModal = () => {
    setIsModalOpen(false)
    setSelectedEvent(null)
  }

  return (
    <div className="min-h-screen bg-bg-primary pb-bottom-nav">
      <Header />

      <main>
        {/* Hero Section */}
        <section className="relative overflow-hidden">
          {/* Red accent bar */}
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-accent-danger via-accent-danger/80 to-transparent" />

          {/* Background glow */}
          <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 0%, rgba(239,68,68,0.08) 0%, transparent 70%)' }} />
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] md:w-[900px] h-[300px] md:h-[450px] rounded-full blur-3xl opacity-60 bg-accent-danger/5" />

          <div className="relative max-w-7xl mx-auto px-4 pt-6 pb-8 md:pt-8 md:pb-12">
            {/* Breadcrumb */}
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-text-tertiary hover:text-text-secondary transition-colors text-sm mb-6 md:mb-8 group"
            >
              <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
              <span>Inicio</span>
            </Link>

            <div className="text-center max-w-3xl mx-auto">
              {/* Pulsing live icon */}
              <div className="relative inline-block mb-4 md:mb-5">
                <div className="absolute inset-0 rounded-full blur-2xl opacity-40 scale-150 bg-accent-danger animate-pulse" />
                <div className="relative flex items-center justify-center w-16 h-16 md:w-20 md:h-20 rounded-full bg-accent-danger/20 border-2 border-accent-danger/40">
                  <Radio className="w-8 h-8 md:w-10 md:h-10 text-accent-danger" />
                </div>
              </div>

              <h1 className="text-2xl xs:text-3xl md:text-4xl lg:text-5xl font-display font-bold text-text-primary mb-2 md:mb-3">
                EN <span className="text-accent-danger">VIVO</span>
              </h1>
              <p className="text-text-secondary text-sm xs:text-base md:text-lg mb-4 xs:mb-5 md:mb-6">
                Todos los eventos en vivo con las mejores cuotas
              </p>

              {/* Live count badge */}
              {!loading && (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-accent-danger/15 border border-accent-danger/30">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent-danger opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent-danger" />
                  </span>
                  <span className="text-accent-danger font-semibold text-sm">
                    {liveEvents.length} {liveEvents.length === 1 ? 'evento en vivo' : 'eventos en vivo'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Odds Comparison Modal */}
        <OddsComparisonModal
          event={selectedEvent}
          isOpen={isModalOpen}
          onClose={handleCloseModal}
        />

        {/* Sport Filter */}
        {!loading && liveEvents.length > 0 && (
          <section className="max-w-7xl mx-auto px-4 pt-5 md:pt-6 fade-in-up">
            <div className="relative">
              <div className="absolute right-0 top-0 bottom-2 w-8 bg-gradient-to-l from-bg-primary to-transparent z-10 pointer-events-none md:hidden" />

              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
                <button
                  onClick={() => setSelectedSport(null)}
                  className={cn(
                    'flex items-center gap-1.5 px-3.5 py-2 rounded-lg border transition-all duration-200 shrink-0 text-sm font-medium tap-none active:scale-[0.97]',
                    !selectedSport
                      ? 'bg-accent-danger/15 border-accent-danger/40 text-accent-danger shadow-sm'
                      : 'bg-bg-secondary border-border text-text-secondary hover:border-border-hover hover:text-text-primary'
                  )}
                >
                  Todos
                  <span className={cn(
                    'text-xs px-1.5 py-0.5 rounded-md',
                    !selectedSport ? 'bg-accent-danger/20' : 'bg-bg-tertiary'
                  )}>
                    {liveEvents.length}
                  </span>
                </button>
                {sports.map(sport => {
                  const count = sportCounts[sport.id] || 0
                  if (count === 0) return null
                  return (
                    <button
                      key={sport.id}
                      onClick={() => setSelectedSport(sport.id)}
                      className={cn(
                        'flex items-center gap-1.5 px-3.5 py-2 rounded-lg border transition-all duration-200 shrink-0 text-sm font-medium tap-none active:scale-[0.97]',
                        selectedSport === sport.id
                          ? 'border-transparent shadow-sm'
                          : 'bg-bg-secondary border-border text-text-secondary hover:border-border-hover hover:text-text-primary'
                      )}
                      style={
                        selectedSport === sport.id
                          ? { backgroundColor: `${sport.color}18`, borderColor: `${sport.color}40`, color: sport.color }
                          : undefined
                      }
                    >
                      <span>{sport.icon}</span>
                      {sport.shortName}
                      <span className={cn(
                        'text-xs px-1.5 py-0.5 rounded-md',
                        selectedSport === sport.id ? 'bg-white/10' : 'bg-bg-tertiary'
                      )}>
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </section>
        )}

        {/* Events */}
        <section className="max-w-7xl mx-auto px-4 pt-6 pb-8 md:pt-8 md:pb-12">
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 mb-6 text-red-400 text-sm">
              Error al cargar eventos: {error}
            </div>
          )}

          {loading ? (
            <div>
              <div className="flex items-center gap-3 mb-6">
                <Spinner size="sm" />
                <span className="text-text-secondary text-sm">Buscando eventos en vivo...</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4">
                {[1, 2, 3, 4, 5, 6].map(i => (
                  <EventCardSkeleton key={i} />
                ))}
              </div>
            </div>
          ) : filteredEvents.length > 0 ? (
            <div className="space-y-8">
              {/* If no sport filter, group by sport */}
              {!selectedSport ? (
                Object.entries(eventsBySport).map(([sport, events]) => {
                  const config = getSportConfig(sport)
                  if (!config) return null
                  return (
                    <div key={sport}>
                      <div className="flex items-center gap-2 mb-4">
                        <span className="text-xl">{config.icon}</span>
                        <h2 className="text-base md:text-lg font-semibold text-text-primary">
                          {config.name}
                        </h2>
                        <span className="text-text-tertiary text-sm">({events.length})</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4">
                        {events.map(event => (
                          <EventCard
                            key={event.id}
                            event={event}
                            providers={providers}
                            variant="featured"
                            onCompareClick={() => handleEventClick(event)}
                          />
                        ))}
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4 stagger-children">
                  {filteredEvents.map(event => (
                    <EventCard
                      key={event.id}
                      event={event}
                      providers={providers}
                      variant="featured"
                      onCompareClick={() => handleEventClick(event)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-16 md:py-20">
              <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-accent-danger/10 mb-5">
                <Radio className="w-10 h-10 text-accent-danger/50" />
              </div>
              <p className="text-text-primary font-medium text-lg mb-1">
                Sin eventos en vivo
              </p>
              <p className="text-text-tertiary text-sm mb-6 max-w-sm mx-auto">
                {selectedSport
                  ? 'No hay eventos en vivo para este deporte en este momento.'
                  : 'No hay eventos en vivo en este momento. Los eventos se actualizan automaticamente.'}
              </p>
              <button
                onClick={() => refetch()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-bg-secondary border border-border text-text-secondary hover:text-text-primary hover:border-border-hover transition-all text-sm font-medium"
              >
                <RefreshCw className="w-4 h-4" />
                Actualizar
              </button>
            </div>
          )}
        </section>
      </main>

      <Footer />
      <BottomNav liveCount={liveEvents.length} />
    </div>
  )
}

'use client'

import { useState, useMemo, useEffect } from 'react'
import Link from 'next/link'
import { Header } from '@/components/organisms/Header'
import { Footer } from '@/components/organisms/Footer'
import { BottomNav } from '@/components/organisms/BottomNav'
import { EventCard } from '@/components/organisms/EventCard'
import { OddsComparisonModal } from '@/components/organisms/OddsComparisonModal'
import { LiveBanner } from '@/components/organisms/LiveBanner'
import { Button } from '@/components/atoms/Button'
import { Badge } from '@/components/atoms/Badge'
import { EventCardSkeleton } from '@/components/atoms/Skeleton'
import { Spinner } from '@/components/atoms/Spinner'
import { useCalienteEvents } from '@/hooks/useCaliente'
import { getSportConfig, sports, getSportRoute } from '@/config/sports'
import { providers } from '@/config/providers'
import { cn } from '@/lib/utils'
import { ChevronLeft, Trophy, Radio, BarChart3, ChevronDown } from 'lucide-react'
import type { SportType, Event } from '@/types'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'

interface SportPageProps {
  sport: SportType
}

export function SportPage({ sport }: SportPageProps) {
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [visibleCount, setVisibleCount] = useState(12)
  const [selectedLeague, setSelectedLeague] = useState<string | null>(null)

  const { pageReady } = useNavigationLoader()
  const sportConfig = getSportConfig(sport)
  const { events, loading, error } = useCalienteEvents(sport, true)

  useEffect(() => {
    if (!loading) pageReady()
  }, [loading, pageReady])

  const liveEvents = useMemo(() => events.filter(e => e.status === 'live'), [events])

  const leagues = useMemo(() => {
    const leagueMap = new Map<string, { id: string; name: string; count: number }>()
    events.forEach(event => {
      const existing = leagueMap.get(event.league.id)
      if (existing) {
        existing.count++
      } else {
        leagueMap.set(event.league.id, {
          id: event.league.id,
          name: event.league.name,
          count: 1,
        })
      }
    })
    return Array.from(leagueMap.values()).sort((a, b) => b.count - a.count)
  }, [events])

  const filteredEvents = useMemo(() => {
    if (!selectedLeague) return events
    return events.filter(e => e.league.id === selectedLeague)
  }, [events, selectedLeague])

  const handleEventClick = (event: Event) => {
    setSelectedEvent(event)
    setIsModalOpen(true)
  }

  const handleCloseModal = () => {
    setIsModalOpen(false)
    setSelectedEvent(null)
  }

  if (!sportConfig) return null

  const otherSports = sports.filter(s => s.id !== sport)

  return (
    <div className="min-h-screen bg-bg-primary pb-bottom-nav">
      <Header />

      <main>
        {/* Hero Section */}
        <section className="relative overflow-hidden">
          {/* Gradient accent bar */}
          <div
            className="absolute top-0 left-0 right-0 h-1"
            style={{ background: `linear-gradient(90deg, ${sportConfig.color}, ${sportConfig.color}80, transparent)` }}
          />

          {/* Background layers */}
          <div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(ellipse at 50% 0%, ${sportConfig.color}12 0%, transparent 70%)`,
            }}
          />
          <div
            className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] md:w-[900px] h-[300px] md:h-[450px] rounded-full blur-3xl opacity-60"
            style={{ backgroundColor: `${sportConfig.color}10` }}
          />

          {/* Floating decorative icons - desktop only */}
          <div className="hidden lg:block absolute top-8 right-[15%] text-5xl opacity-10 animate-bounce" style={{ animationDuration: '3s' }}>
            {sportConfig.icon}
          </div>
          <div className="hidden lg:block absolute bottom-8 left-[12%] text-4xl opacity-[0.07] animate-bounce" style={{ animationDuration: '4s', animationDelay: '1s' }}>
            {sportConfig.icon}
          </div>

          <div className="relative max-w-7xl mx-auto px-4 pt-6 pb-8 md:pt-8 md:pb-12">
            {/* Breadcrumb */}
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-text-tertiary hover:text-text-secondary transition-colors text-sm mb-6 md:mb-8 group"
            >
              <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
              <span>Inicio</span>
            </Link>

            <div className="text-center max-w-3xl mx-auto">
              {/* Sport icon with glow ring */}
              <div className="relative inline-block mb-4 md:mb-5">
                <div
                  className="absolute inset-0 rounded-full blur-2xl opacity-30 scale-150"
                  style={{ backgroundColor: sportConfig.color }}
                />
                <span className="relative text-5xl md:text-6xl lg:text-7xl block">
                  {sportConfig.icon}
                </span>
              </div>

              <h1 className="text-2xl xs:text-3xl md:text-4xl lg:text-5xl font-display font-bold text-text-primary mb-2 md:mb-3 text-balance">
                {sportConfig.name}
              </h1>
              <p className="text-text-secondary text-sm xs:text-base md:text-lg mb-4 xs:mb-5 md:mb-6">
                Compara las mejores cuotas de {sportConfig.name.toLowerCase()} en Mexico
              </p>

              {/* Quick sport switcher */}
              <div className="flex items-center justify-center gap-1.5 xs:gap-2 flex-wrap">
                {otherSports.map(s => (
                  <Link
                    key={s.id}
                    href={getSportRoute(s.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-bg-secondary/80 border border-border text-text-tertiary hover:text-text-primary hover:border-border-hover transition-all duration-200 text-xs font-medium"
                  >
                    <span>{s.icon}</span>
                    <span className="hidden sm:inline">{s.shortName}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Live Events Banner */}
        {liveEvents.length > 0 && (
          <section className="max-w-7xl mx-auto px-4 -mt-2 md:-mt-4 relative z-10 fade-in-up">
            <LiveBanner
              events={liveEvents}
              onEventClick={(event) => handleEventClick(event)}
            />
          </section>
        )}

        {/* Odds Comparison Modal */}
        <OddsComparisonModal
          event={selectedEvent}
          isOpen={isModalOpen}
          onClose={handleCloseModal}
        />

        {/* Stats Bar */}
        {!loading && events.length > 0 && (
          <section className="max-w-7xl mx-auto px-4 pt-6 md:pt-8 fade-in-up">
            <div className="grid grid-cols-3 gap-2 sm:gap-3 md:flex md:items-center md:justify-center md:gap-4">
              <div className="flex flex-col md:flex-row items-center gap-1 md:gap-2 px-3 py-2.5 md:px-5 md:py-3 bg-bg-secondary rounded-xl border border-border">
                <Trophy className="w-4 h-4 text-text-tertiary hidden md:block" />
                <span className="text-text-tertiary text-xs md:text-sm">Eventos</span>
                <span className="font-bold text-text-primary text-lg md:text-base" style={{ color: sportConfig.color }}>
                  {events.length}
                </span>
              </div>

              <div
                className={cn(
                  'flex flex-col md:flex-row items-center gap-1 md:gap-2 px-3 py-2.5 md:px-5 md:py-3 rounded-xl border',
                  liveEvents.length > 0
                    ? 'bg-accent-danger/10 border-accent-danger/30'
                    : 'bg-bg-secondary border-border'
                )}
              >
                <Radio className={cn('w-4 h-4 hidden md:block', liveEvents.length > 0 ? 'text-accent-danger' : 'text-text-tertiary')} />
                <span className="text-xs md:text-sm text-text-tertiary">En vivo</span>
                <span className={cn('font-bold text-lg md:text-base', liveEvents.length > 0 ? 'text-accent-danger' : 'text-text-primary')}>
                  {liveEvents.length}
                </span>
              </div>

              <div className="flex flex-col md:flex-row items-center gap-1 md:gap-2 px-3 py-2.5 md:px-5 md:py-3 bg-bg-secondary rounded-xl border border-border">
                <BarChart3 className="w-4 h-4 text-text-tertiary hidden md:block" />
                <span className="text-text-tertiary text-xs md:text-sm">Ligas</span>
                <span className="font-bold text-text-primary text-lg md:text-base">
                  {leagues.length}
                </span>
              </div>
            </div>
          </section>
        )}

        {/* League Filter */}
        {!loading && leagues.length > 1 && (
          <section className="max-w-7xl mx-auto px-4 pt-5 md:pt-6 fade-in-up">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-text-tertiary mb-3 px-1">
              Filtrar por liga
            </h3>
            <div className="relative">
              {/* Scroll fade indicators */}
              <div className="absolute right-0 top-0 bottom-2 w-8 bg-gradient-to-l from-bg-primary to-transparent z-10 pointer-events-none md:hidden" />

              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
                <button
                  onClick={() => setSelectedLeague(null)}
                  className={cn(
                    'flex items-center gap-1.5 px-3.5 py-2 rounded-lg border transition-all duration-200 shrink-0 text-sm font-medium tap-none active:scale-[0.97]',
                    !selectedLeague
                      ? 'border-transparent shadow-sm'
                      : 'bg-bg-secondary border-border text-text-secondary hover:border-border-hover hover:text-text-primary'
                  )}
                  style={
                    !selectedLeague
                      ? { backgroundColor: `${sportConfig.color}18`, borderColor: `${sportConfig.color}40`, color: sportConfig.color }
                      : undefined
                  }
                >
                  Todas
                  <span className={cn(
                    'text-xs px-1.5 py-0.5 rounded-md',
                    !selectedLeague ? 'bg-white/10' : 'bg-bg-tertiary'
                  )}>
                    {events.length}
                  </span>
                </button>
                {leagues.map(league => (
                  <button
                    key={league.id}
                    onClick={() => setSelectedLeague(league.id)}
                    className={cn(
                      'flex items-center gap-1.5 px-3.5 py-2 rounded-lg border transition-all duration-200 shrink-0 text-sm font-medium tap-none active:scale-[0.97]',
                      selectedLeague === league.id
                        ? 'border-transparent shadow-sm'
                        : 'bg-bg-secondary border-border text-text-secondary hover:border-border-hover hover:text-text-primary'
                    )}
                    style={
                      selectedLeague === league.id
                        ? { backgroundColor: `${sportConfig.color}18`, borderColor: `${sportConfig.color}40`, color: sportConfig.color }
                        : undefined
                    }
                  >
                    {league.name}
                    <span className={cn(
                      'text-xs px-1.5 py-0.5 rounded-md',
                      selectedLeague === league.id ? 'bg-white/10' : 'bg-bg-tertiary'
                    )}>
                      {league.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Events Grid */}
        <section className="max-w-7xl mx-auto px-4 pt-6 pb-8 md:pt-8 md:pb-12">
          {/* Section Header */}
          {!loading && filteredEvents.length > 0 && (
            <div className="flex items-center justify-between mb-4 md:mb-6">
              <h2 className="text-base md:text-lg font-semibold text-text-primary">
                {selectedLeague
                  ? leagues.find(l => l.id === selectedLeague)?.name
                  : 'Todos los eventos'
                }
                <span className="ml-2 text-text-tertiary font-normal text-sm">
                  ({filteredEvents.length})
                </span>
              </h2>
            </div>
          )}

          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 mb-6 text-red-400 text-sm">
              Error al cargar eventos: {error}
            </div>
          )}

          {loading ? (
            <div>
              {/* Loading header skeleton */}
              <div className="flex items-center gap-3 mb-6">
                <Spinner size="sm" />
                <span className="text-text-secondary text-sm">Cargando eventos de {sportConfig.name.toLowerCase()}...</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4">
                {[1, 2, 3, 4, 5, 6].map(i => (
                  <EventCardSkeleton key={i} />
                ))}
              </div>
            </div>
          ) : filteredEvents.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4 stagger-children">
              {filteredEvents.slice(0, visibleCount).map(event => (
                <EventCard
                  key={event.id}
                  event={event}
                  providers={providers}
                  variant="featured"
                  onCompareClick={() => handleEventClick(event)}
                />
              ))}
            </div>
          ) : (
            <div className="text-center py-16 md:py-20">
              <div
                className="inline-flex items-center justify-center w-20 h-20 rounded-2xl mb-5"
                style={{ backgroundColor: `${sportConfig.color}15` }}
              >
                <span className="text-4xl">{sportConfig.icon}</span>
              </div>
              <p className="text-text-primary font-medium text-lg mb-1">
                Sin eventos disponibles
              </p>
              <p className="text-text-tertiary text-sm mb-4 max-w-sm mx-auto">
                {selectedLeague
                  ? 'No hay eventos programados para esta liga en este momento.'
                  : `No hay eventos de ${sportConfig.name.toLowerCase()} disponibles en este momento.`
                }
              </p>
              {selectedLeague && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSelectedLeague(null)}
                >
                  Ver todos los eventos
                </Button>
              )}
            </div>
          )}

          {filteredEvents.length > visibleCount && (
            <div className="text-center mt-8 md:mt-10">
              <Button
                variant="secondary"
                size="lg"
                onClick={() => setVisibleCount(prev => prev + 12)}
                className="group"
              >
                <ChevronDown className="w-4 h-4 mr-2 group-hover:translate-y-0.5 transition-transform" />
                Cargar mas eventos
                <span className="ml-1.5 text-text-tertiary">
                  ({filteredEvents.length - visibleCount} restantes)
                </span>
              </Button>
            </div>
          )}
        </section>
      </main>

      <Footer />
      <BottomNav liveCount={liveEvents.length} />
    </div>
  )
}

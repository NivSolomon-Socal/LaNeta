'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { Header } from '@/components/organisms/Header'
import { Footer } from '@/components/organisms/Footer'
import { BottomNav } from '@/components/organisms/BottomNav'
import { StatsBanner } from '@/components/organisms/StatsBanner'
import { EventCard } from '@/components/organisms/EventCard'
import { OddsComparisonModal } from '@/components/organisms/OddsComparisonModal'
import { LiveBanner } from '@/components/organisms/LiveBanner'
import { OfferBanner } from '@/components/organisms/OfferBanner'
import { AdCarousel } from '@/components/organisms/AdCarousel'
import { RewardsBanner } from '@/components/organisms/RewardsBanner'
import { SportTabs } from '@/components/molecules/SportTab'
import { Button } from '@/components/atoms/Button'
import { Badge } from '@/components/atoms/Badge'
import { EventCardSkeleton } from '@/components/atoms/Skeleton'
import { Spinner } from '@/components/atoms/Spinner'
import { ScreenLoader } from '@/components/Loader'
import { useCalienteEvents, useTopEvents } from '@/hooks/useCaliente'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { useTour } from '@/contexts/TourContext'
import { providers } from '@/config/providers'
import { sports } from '@/config/sports'
import { Event, SportType } from '@/types'
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselPrevious,
  CarouselNext,
  CarouselDots,
} from '@/components/atoms/Carousel'
import Autoplay from 'embla-carousel-autoplay'

interface DashboardClientProps {
  initialTopEvents: Event[]
}

export default function DashboardClient({ initialTopEvents }: DashboardClientProps) {
  const [activeSport, setActiveSport] = useState<SportType | null>(null)
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [visibleCount, setVisibleCount] = useState(9) // Show 9 initially (3 rows of 3)
  const [isLoading, setIsLoading] = useState(true)
  const { pageReady } = useNavigationLoader()
  const { isActive: isTourActive, hasCompletedTour, startTour, registerActionHandler } = useTour()

  const handleEventClick = (event: Event) => {
    setSelectedEvent(event)
    setIsModalOpen(true)
  }

  const handleCloseModal = () => {
    setIsModalOpen(false)
    setSelectedEvent(null)
  }

  // Fetch events based on selected sport
  const { events, loading, error, refetch } = useCalienteEvents(activeSport || 'futbol', true)
  // Client-side refresh of top events (will update after initial SSR data)
  const { events: topEvents, loading: topLoading } = useTopEvents(7)

  // Signal page ready when data loads
  useEffect(() => {
    if (!loading && !topLoading) pageReady()
  }, [loading, topLoading, pageReady])

  // Auto-start tour for new users after page loads
  useEffect(() => {
    if (!loading && !topLoading && !isLoading && !hasCompletedTour && !isTourActive) {
      const timer = setTimeout(startTour, 800)
      return () => clearTimeout(timer)
    }
  }, [loading, topLoading, isLoading, hasCompletedTour, isTourActive, startTour])

  // Register tour action handlers
  useEffect(() => {
    registerActionHandler((actionId: string) => {
      switch (actionId) {
        case 'open-sidebar':
          setIsSidebarOpen(true)
          break
        case 'close-sidebar':
          setIsSidebarOpen(false)
          break
        case 'open-modal': {
          const firstEvent = events[0] || initialTopEvents[0]
          if (firstEvent) {
            setSelectedEvent(firstEvent)
            setIsModalOpen(true)
          }
          break
        }
        case 'close-modal':
          setIsModalOpen(false)
          setSelectedEvent(null)
          break
        case 'show-watch-buttons':
          document.querySelectorAll('[data-tour="tour-watch-button"]').forEach(el => {
            const htmlEl = el as HTMLElement
            htmlEl.style.opacity = '1'
            htmlEl.classList.remove('opacity-0')
            htmlEl.classList.add('opacity-100')
          })
          break
        case 'hide-watch-buttons':
          document.querySelectorAll('[data-tour="tour-watch-button"]').forEach(el => {
            const htmlEl = el as HTMLElement
            htmlEl.style.opacity = ''
            htmlEl.classList.remove('opacity-100')
            htmlEl.classList.add('opacity-0')
          })
          break
      }
    })
  }, [registerActionHandler, events, initialTopEvents])

  // Reset visible count when sport changes
  useEffect(() => {
    setVisibleCount(9)
  }, [activeSport])

  // Use SSR top events immediately, then swap in client-fetched ones when ready
  const featuredEvents = useMemo(() => {
    // Prefer fresh client-side data once loaded
    if (!topLoading && topEvents.length > 0) {
      return topEvents
    }
    // Use SSR data while client fetch is in progress
    if (initialTopEvents.length > 0) {
      return initialTopEvents
    }
    // Final fallback: use sport events
    if (events.length > 0) {
      return events.slice(0, 5).map(e => ({ ...e, isFeatured: true }))
    }
    return []
  }, [topEvents, topLoading, initialTopEvents, events])
  const liveEvents = events.filter((e) => e.status === 'live')
  const displayEvents = events

  return (
    <div className="min-h-screen bg-bg-primary pb-bottom-nav">
      {isLoading && <ScreenLoader onLoadComplete={() => setIsLoading(false)} />}
      <Header
        isSidebarOpen={isSidebarOpen}
        onSidebarOpenChange={setIsSidebarOpen}
      />

      <main>
        {/* Hero Section */}
        <section className="relative overflow-x-clip">
          {/* Background gradient */}
          <div className="absolute inset-0 bg-gradient-to-br from-accent-primary/10 via-bg-primary to-accent-premium/10" />
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[400px] bg-accent-primary/20 rounded-full blur-3xl" />

          <div className="relative max-w-7xl mx-auto px-4 py-8 xs:py-12 md:py-24">
            <div className="text-center max-w-3xl mx-auto">
              <Badge variant="premium" size="md" className="mb-3 md:mb-4">
                #1 en Mexico
              </Badge>

              <h1 className="text-2xl xs:text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-display font-bold text-text-primary mb-4 md:mb-6 text-balance leading-tight">
                Compara las{' '}
                <span className="gradient-text">mejores cuotas</span> de Mexico
                en un solo lugar
              </h1>
            </div>

            <section data-tour="featured-carousel" className="w-full py-8">
              {featuredEvents.length > 0 ? (
                <Carousel
                  opts={{
                    align: 'start',
                    loop: true,
                  }}
                  plugins={[
                    Autoplay({
                      delay: 5000,
                      stopOnInteraction: true,
                    }),
                  ]}
                  className="w-full"
                >
                  <CarouselContent className="-ml-4">
                    {featuredEvents.map((event) => (
                      <CarouselItem
                        key={event.id}
                        className="pl-4 basis-full md:basis-1/2 lg:basis-1/3"
                      >
                        <EventCard
                          event={event}
                          providers={providers}
                          variant="featured"
                          onCompareClick={() => handleEventClick(event)}
                        />
                      </CarouselItem>
                    ))}
                  </CarouselContent>
                  <CarouselPrevious className="hidden md:flex" />
                  <CarouselNext className="hidden md:flex" />
                  <CarouselDots />
                </Carousel>
              ) : topLoading ? (
                <div className="flex items-center justify-center py-16">
                  <div className="flex flex-col items-center gap-4">
                    <Spinner size="lg" />
                  </div>
                </div>
              ) : (
                <AdCarousel />
              )}
            </section>
          </div>
        </section>

        {/* Live Events Banner */}
        {liveEvents.length > 0 && (
          <section className="max-w-7xl mx-auto px-4 -mt-6 relative z-10">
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

        {/* Rewards Awareness Banner */}
        <section className="max-w-7xl mx-auto px-4 pt-6">
          <RewardsBanner />
        </section>

        {/* Sports Quick Nav */}
        <section className="max-w-7xl mx-auto px-4 py-6 md:py-8">
          <h2 className="text-lg md:text-xl font-bold text-text-primary mb-3 md:mb-4 text-center">
            Explorar por Deporte
          </h2>
          <div data-tour="sport-tabs" className="flex justify-start xs:justify-center gap-2 xs:gap-3 overflow-x-auto no-scrollbar pb-2 -mx-4 px-4 xs:mx-0 xs:px-0">
            {sports.map((sport) => (
              <button
                key={sport.id}
                onClick={() => setActiveSport(sport.id as SportType)}
                className={`flex items-center gap-1.5 xs:gap-2 px-3 xs:px-5 py-2.5 xs:py-3 rounded-xl border transition-all duration-200 shrink-0 tap-none active:scale-[0.97] ${activeSport === sport.id
                    ? 'bg-accent-primary/10 border-accent-primary text-accent-primary'
                    : 'bg-bg-secondary border-border text-text-secondary hover:border-border-hover hover:text-text-primary'
                  }`}
              >
                <span className="text-lg xs:text-xl">{sport.icon}</span>
                <span className="font-medium text-sm xs:text-base">{sport.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* All Events Grid */}
        <section className="max-w-7xl mx-auto px-4 py-6 md:py-8">
          <div className="flex items-center justify-center mb-4 md:mb-6">
            <SportTabs
              sports={sports.slice(0, 4)}
              activeSport={activeSport || ''}
              onSportChange={(s) => setActiveSport(s as SportType)}
              className="hidden lg:flex"
            />
          </div>

          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 mb-6 text-red-400">
              Error al cargar eventos: {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <EventCardSkeleton key={i} />
              ))}
            </div>
          ) : displayEvents.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {displayEvents.slice(0, visibleCount).map((event, index) => (
                <div key={event.id} {...(index === 0 ? { 'data-tour': 'event-card' } : {})}>
                  <EventCard
                    event={event}
                    providers={providers}
                    variant="featured"
                    onCompareClick={() => handleEventClick(event)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-12 text-text-secondary">
              <p>No hay eventos disponibles para este deporte</p>
              <p className="text-sm mt-2 mb-4">Intenta seleccionar otro deporte o vuelve a intentarlo</p>
              <Button
                variant="secondary"
                size="md"
                onClick={() => refetch()}
                disabled={loading}
              >
                {loading ? 'Cargando...' : 'Intentar de nuevo'}
              </Button>
            </div>
          )}

          {displayEvents.length > visibleCount && (
            <div className="text-center mt-8">
              <Button
                variant="secondary"
                size="lg"
                onClick={() => setVisibleCount(prev => prev + 9)}
              >
                Cargar mas eventos ({displayEvents.length - visibleCount} restantes)
              </Button>
            </div>
          )}
        </section>
      </main>

      <Footer />

      {/* Mobile Bottom Navigation */}
      <BottomNav liveCount={liveEvents.length} />
    </div>
  )
}

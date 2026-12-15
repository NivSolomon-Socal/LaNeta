'use client'

import { useEffect, useState, useMemo, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { X, ExternalLink, Clock, MapPin, TrendingUp, ChevronDown, BarChart3 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Event, OddsValue } from '@/types'
import { hasDraw as sportHasDraw } from '@/utils/sports'
import { getTeamLogo } from '@/utils/teamLogoResolver'
import { isWinnerBestForEvent, generateCompetitorOdds } from '@/utils/competitorOdds'
const calienteBetRefUrl = process.env.NEXT_PUBLIC_CALIENTE_BASE_URL 
const winnerTrackingUrl = process.env.NEXT_PUBLIC_WINNER_TRACKING_URL || 'https://www.winner.mx'

// Homepage links for competitor sportsbooks
const competitorLinks: Record<string, string> = {
  codere: 'https://www.codere.mx',
  playdoit: 'https://www.playdoit.mx',
  betmexico: 'https://www.betmexico.mx',
  betmaster: 'https://www.betmaster.com',
  draftea: 'https://www.draftea.com',
  novibet: 'https://www.novibet.mx',
  afun: 'https://www.afun.com',
  winpot: 'https://www.winpot.mx',
  winnermx: winnerTrackingUrl,
}
import { useTrackingParams } from '@/hooks/useTrackingParams'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { SportsbookLogo } from '@/components/atoms/SportsbookLogo'
import { formatDate, getRelativeTime } from '@/lib/utils'

interface OddsComparisonModalProps {
  event: Event | null
  isOpen: boolean
  onClose: () => void
}

interface ProviderOdds {
  id: string
  name: string
  logo: string
  color: string
  homeOdds: number | null
  drawOdds: number | null
  awayOdds: number | null
  isLive: boolean
  deepLink?: string
}

type BetSelection = 'home' | 'draw' | 'away' | null

interface OddsWithBetRef {
  home: number | null
  draw: number | null
  away: number | null
  homeBetRef: string | null
  drawBetRef: string | null
  awayBetRef: string | null
}

export function OddsComparisonModal({ event, isOpen, onClose }: OddsComparisonModalProps) {
  const router = useRouter()
  const { appendTrackingParams } = useTrackingParams()
  const [selectedBet, setSelectedBet] = useState<BetSelection>(null)
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null)
  const [betAmount, setBetAmount] = useState(1000)
  const [betAmountTouched, setBetAmountTouched] = useState(false)
  const [dragY, setDragY] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const sheetRef = useRef<HTMLDivElement>(null)
  const startY = useRef(0)

  // Extract odds from event's already-loaded market data
  const odds = useMemo<OddsWithBetRef>(() => {
    if (!event) return { home: null, draw: null, away: null, homeBetRef: null, drawBetRef: null, awayBetRef: null }
    const market = event.markets?.find((m) => m.marketId === '1x2')
    if (!market) return { home: null, draw: null, away: null, homeBetRef: null, drawBetRef: null, awayBetRef: null }

    const homeOutcome = market.outcomes?.home?.odds?.caliente
    const drawOutcome = market.outcomes?.draw?.odds?.caliente
    const awayOutcome = market.outcomes?.away?.odds?.caliente

    return {
      home: homeOutcome?.value ?? null,
      draw: drawOutcome?.value ?? null,
      away: awayOutcome?.value ?? null,
      homeBetRef: homeOutcome?.betRef ?? null,
      drawBetRef: drawOutcome?.betRef ?? null,
      awayBetRef: awayOutcome?.betRef ?? null,
    }
  }, [event])

  // Close on escape key
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
      document.body.style.overflow = 'hidden'
    }
    return () => {
      document.removeEventListener('keydown', handleEscape)
      document.body.style.overflow = 'unset'
    }
  }, [isOpen, onClose])

  // Reset drag state and selection when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setDragY(0)
      setIsDragging(false)
      setSelectedBet(null)
      setSelectedProviderId(null)
    }
  }, [isOpen])

  // Handle bet selection for any provider
  const handleBetSelect = useCallback((providerId: string, betType: BetSelection) => {
    if (selectedProviderId === providerId && selectedBet === betType) {
      setSelectedBet(null)
      setSelectedProviderId(null)
    } else {
      setSelectedBet(betType)
      setSelectedProviderId(providerId)
    }
  }, [selectedBet, selectedProviderId])

  // Touch handlers for swipe to close (mobile bottom sheet)
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    startY.current = e.touches[0].clientY
    setIsDragging(true)
  }, [])

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!isDragging) return
    const currentY = e.touches[0].clientY
    const diff = currentY - startY.current
    // Only allow dragging down
    if (diff > 0) {
      setDragY(diff)
    }
  }, [isDragging])

  const handleTouchEnd = useCallback(() => {
    setIsDragging(false)
    // Close if dragged more than 150px
    if (dragY > 150) {
      onClose()
    }
    setDragY(0)
  }, [dragY, onClose])

  // Pool of competitor sportsbooks (excluding Caliente which always shows)
  const competitorPool: { id: string; name: string; logo: string; color: string }[] = useMemo(() => [
    { id: 'winnermx', name: 'Winner.mx', logo: 'WNR', color: '#FFD700' },
    { id: 'codere', name: 'Codere', logo: 'COD', color: '#00A650' },
    { id: 'playdoit', name: 'Playdoit', logo: 'PLY', color: '#FF6600' },
    { id: 'betmexico', name: 'BetMexico', logo: 'BMX', color: '#D4145A' },
    { id: 'betmaster', name: 'BetMaster', logo: 'BM', color: '#FFC107' },
    { id: 'draftea', name: 'Draftea', logo: 'DFT', color: '#7B2FF7' },
    { id: 'novibet', name: 'Novibet', logo: 'NOV', color: '#E8360E' },
    { id: 'afun', name: 'Afun', logo: 'AFN', color: '#00D4AA' },
    { id: 'winpot', name: 'Winpot', logo: 'WIN', color: '#1B3A7B' },
  ], [])

  // Deterministically pick 2-4 random competitors based on event id
  // Winner.mx is always included
  const selectedCompetitors = useMemo(() => {
    const eventId = event?.id || ''
    // Simple hash from event id for deterministic randomness
    let hash = 0
    for (let i = 0; i < eventId.length; i++) {
      hash = ((hash << 5) - hash) + eventId.charCodeAt(i)
      hash |= 0
    }
    const otherCompetitors = competitorPool.filter(c => c.id !== 'winnermx')
    const count = 1 + (Math.abs(hash) % 3) // 1 to 3 additional competitors
    const shuffled = [...otherCompetitors].sort((a, b) => {
      const ha = ((hash * 31 + a.id.charCodeAt(0)) | 0)
      const hb = ((hash * 31 + b.id.charCodeAt(0)) | 0)
      return ha - hb
    })
    const winner = competitorPool.find(c => c.id === 'winnermx')!
    return [winner, ...shuffled.slice(0, count)]
  }, [event?.id, competitorPool])

  // Deterministically decide if Winner.mx has the best odds (~20% per sport type)
  const isWinnerBest = useMemo(() => {
    return isWinnerBestForEvent(event?.id || '', event?.sport || '')
  }, [event?.id, event?.sport])

  // Generate competitor odds - Winner.mx gets boosted odds ~20% of the time
  const competitorOdds = useMemo(() => {
    const eventId = event?.id || ''
    const result: Record<string, { home: number | null; draw: number | null; away: number | null }> = {}
    selectedCompetitors.forEach((comp) => {
      // Create a deterministic seed from event id + competitor id
      let seed = 0
      const key = `${eventId}:${comp.id}`
      for (let i = 0; i < key.length; i++) {
        seed = ((seed << 5) - seed) + key.charCodeAt(i)
        seed |= 0
      }
      const boost = comp.id === 'winnermx' && isWinnerBest
      result[comp.id] = generateCompetitorOdds(odds.home, odds.draw, odds.away, boost, seed)
    })
    return result
  }, [event?.id, odds.home, odds.draw, odds.away, selectedCompetitors, isWinnerBest])

  // The best provider is always first in the sorted list
  const bestProviderId = isWinnerBest ? 'winnermx' : 'caliente'

  // Generate bet URL based on selected provider
  const getBetUrl = useCallback(() => {
    if (!selectedProviderId) return '#'

    let url: string
    if (selectedProviderId === 'caliente') {
      const betRef = selectedBet === 'home' ? odds.homeBetRef
        : selectedBet === 'away' ? odds.awayBetRef
        : odds.drawBetRef
      if (!betRef) return '#'
      url = `${calienteBetRefUrl}&bet_ref=${betRef}`
    } else if (selectedProviderId === 'winnermx') {
      url = winnerTrackingUrl
    } else {
      url = competitorLinks[selectedProviderId] || '#'
    }

    return url === '#' ? '#' : appendTrackingParams(url)
  }, [selectedBet, selectedProviderId, odds.homeBetRef, odds.drawBetRef, odds.awayBetRef, appendTrackingParams])

  if (!isOpen || !event) return null

  const { home: homeOdds, draw: drawOdds, away: awayOdds } = odds

  const hasDraw = sportHasDraw(event.sport)

  // Provider data - Caliente has real data, competitors have degraded odds
  // When Winner.mx has best odds, it shows first, then Caliente second
  const caliente: ProviderOdds = {
    id: 'caliente',
    name: 'Caliente',
    logo: 'CAL',
    color: '#E30613',
    homeOdds,
    drawOdds,
    awayOdds,
    isLive: true,
    deepLink: calienteBetRefUrl || '',
  }
  const competitors: ProviderOdds[] = selectedCompetitors.map((comp) => ({
    id: comp.id,
    name: comp.name,
    logo: comp.logo,
    color: comp.color,
    homeOdds: competitorOdds[comp.id]?.home ?? null,
    drawOdds: competitorOdds[comp.id]?.draw ?? null,
    awayOdds: competitorOdds[comp.id]?.away ?? null,
    isLive: true,
    deepLink: competitorLinks[comp.id] || '#',
  }))

  // When Winner.mx is best: Winner first, then Caliente, then rest
  // Otherwise: Caliente first, then all competitors
  const providers: ProviderOdds[] = isWinnerBest
    ? [
        ...competitors.filter(c => c.id === 'winnermx'),
        caliente,
        ...competitors.filter(c => c.id !== 'winnermx'),
      ]
    : [caliente, ...competitors]

  // Find best odds for each outcome
  const bestHome = Math.max(...providers.map((p) => p.homeOdds || 0))
  const bestDraw = Math.max(...providers.map((p) => p.drawOdds || 0))
  const bestAway = Math.max(...providers.map((p) => p.awayOdds || 0))

  // Format decimal odds as payout for bet amount
  const formatOdds = (value: number | null) => {
    if (value === null) return '-'
    const payout = value * betAmount
    return `$${payout.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
  }

  return (
    <div className="fixed inset-0 z-50">
      {/* Backdrop */}
      <div
        className={cn(
          'absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity',
          isDragging ? 'opacity-50' : 'opacity-100'
        )}
        onClick={onClose}
      />

      {/* Desktop Modal */}
      <div className="hidden md:flex items-center justify-center h-full p-4">
        <div data-tour="tour-modal-content" className="relative w-full max-w-xl bg-bg-primary rounded-2xl border border-border shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          {/* Header */}
          <div className="relative bg-gradient-to-r from-accent-primary/15 via-bg-secondary to-accent-premium/15 px-4 py-3 border-b border-border">
            <button
              onClick={onClose}
              className="absolute top-3 right-3 p-1.5 rounded-full bg-bg-tertiary/50 hover:bg-bg-tertiary text-text-secondary hover:text-text-primary transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 mb-2">
              <Badge variant={event.status === 'live' ? 'live' : 'default'} size="sm">
                {event.status === 'live' ? 'EN VIVO' : event.league.name}
              </Badge>
              {event.status !== 'live' && (
                <span className="text-text-tertiary text-xs flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {getRelativeTime(new Date(event.startTime))}
                </span>
              )}
            </div>

            {/* Teams */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 flex items-center gap-2 min-w-0">
                {getTeamLogo(event.homeTeam.name, event.league.name) ? (
                  <img src={getTeamLogo(event.homeTeam.name, event.league.name)!} alt={event.homeTeam.name} className="w-10 h-10 object-contain shrink-0" />
                ) : (
                  <div className="w-10 h-10 bg-bg-tertiary rounded-full flex items-center justify-center text-sm font-bold text-text-primary shrink-0">
                    {event.homeTeam.shortName?.substring(0, 2) || event.homeTeam.name.substring(0, 2)}
                  </div>
                )}
                <p className="font-semibold text-text-primary text-sm truncate">
                  {event.homeTeam.name}
                </p>
              </div>

              <div className="flex flex-col items-center shrink-0">
                <span className="text-lg font-bold text-text-tertiary">VS</span>
                <span className="text-[10px] text-text-muted">
                  {formatDate(new Date(event.startTime))}
                </span>
              </div>

              <div className="flex-1 flex items-center justify-end gap-2 min-w-0">
                <p className="font-semibold text-text-primary text-sm truncate text-right">
                  {event.awayTeam.name}
                </p>
                {getTeamLogo(event.awayTeam.name, event.league.name) ? (
                  <img src={getTeamLogo(event.awayTeam.name, event.league.name)!} alt={event.awayTeam.name} className="w-10 h-10 object-contain shrink-0" />
                ) : (
                  <div className="w-10 h-10 bg-bg-tertiary rounded-full flex items-center justify-center text-sm font-bold text-text-primary shrink-0">
                    {event.awayTeam.shortName?.substring(0, 2) || event.awayTeam.name.substring(0, 2)}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Odds Comparison Table */}
          <div className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-accent-primary" />
                <h3 className="font-semibold text-text-primary text-sm">Comparar Cuotas</h3>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-text-secondary">Apuesta:</label>
                <div
                  className={cn(
                    'relative rounded-lg',
                    !betAmountTouched && 'animate-bet-nudge ring-1 ring-accent-primary/60'
                  )}
                >
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-text-tertiary pointer-events-none">$</span>
                  <input
                    type="number"
                    value={betAmount}
                    onChange={(e) => {
                      setBetAmount(Math.max(0, Number(e.target.value)))
                      setBetAmountTouched(true)
                    }}
                    onFocus={() => setBetAmountTouched(true)}
                    className="w-24 pl-5 pr-2 py-1 rounded-lg bg-bg-tertiary border border-border text-text-primary text-xs text-right focus:outline-none focus:ring-2 focus:ring-accent-primary/50"
                  />
                </div>
              </div>
            </div>

            {/* Table Header */}
            <div className="flex items-center gap-2 mb-2 px-3">
              <div className="w-28 text-xs font-medium text-text-tertiary">Proveedor</div>
              <div className={cn('flex-1 flex gap-2', hasDraw ? 'justify-center' : 'justify-evenly')}>
                <div className="text-xs font-medium text-text-tertiary text-center min-w-[60px]">
                  {event.homeTeam.shortName || '1'}
                </div>
                {hasDraw && (
                  <div className="text-xs font-medium text-text-tertiary text-center min-w-[60px]">X</div>
                )}
                <div className="text-xs font-medium text-text-tertiary text-center min-w-[60px]">
                  {event.awayTeam.shortName || '2'}
                </div>
              </div>
            </div>

            {/* Provider Rows */}
            <div className="space-y-1.5">
              {providers.map((provider) => (
                <div
                  key={provider.id}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2 rounded-lg border transition-all',
                    provider.isLive
                      ? 'bg-bg-secondary border-border hover:border-accent-primary/50'
                      : 'bg-bg-tertiary/50 border-border/50 opacity-60',
                    provider.id === providers[0].id && 'ring-1 ring-yellow-400 border-yellow-400/60 shadow-[0_0_12px_rgba(234,179,8,0.3)] bg-gradient-to-r from-yellow-500/10 via-bg-secondary to-yellow-500/10'
                  )}
                >
                  {/* Provider Name */}
                  <div className="w-28 flex items-center gap-2">
                    <SportsbookLogo providerId={provider.id} size="xs" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-text-primary truncate">{provider.name}</p>
                      {provider.isLive ? (
                        <span className="text-[10px] text-accent-success">Disponible</span>
                      ) : (
                        <span className="text-[10px] text-text-muted">Proximamente</span>
                      )}
                    </div>
                  </div>

                  {/* Odds Container */}
                  <div className={cn('flex-1 flex gap-2', hasDraw ? 'justify-center' : 'justify-evenly')}>
                    <button
                      disabled={!provider.homeOdds}
                      onClick={() => handleBetSelect(provider.id, 'home')}
                      className={cn(
                        'px-3 py-1.5 rounded-md font-semibold text-sm transition-all min-w-[60px]',
                        provider.homeOdds
                          ? selectedProviderId === provider.id && selectedBet === 'home'
                            ? 'bg-accent-primary text-white border-2 border-accent-primary ring-2 ring-accent-primary/30'
                            : 'bg-bg-tertiary text-text-primary border border-border hover:border-accent-primary/50 hover:bg-accent-primary/10 cursor-pointer'
                          : 'bg-bg-tertiary/50 text-text-muted cursor-not-allowed'
                      )}
                    >
                      {formatOdds(provider.homeOdds)}
                    </button>

                    {hasDraw && (
                      <button
                        disabled={!provider.drawOdds}
                        onClick={() => handleBetSelect(provider.id, 'draw')}
                        className={cn(
                          'px-3 py-1.5 rounded-md font-semibold text-sm transition-all min-w-[60px]',
                          provider.drawOdds
                            ? selectedProviderId === provider.id && selectedBet === 'draw'
                              ? 'bg-accent-primary text-white border-2 border-accent-primary ring-2 ring-accent-primary/30'
                              : 'bg-bg-tertiary text-text-primary border border-border hover:border-accent-primary/50 hover:bg-accent-primary/10 cursor-pointer'
                            : 'bg-bg-tertiary/50 text-text-muted cursor-not-allowed'
                        )}
                      >
                        {formatOdds(provider.drawOdds)}
                      </button>
                    )}

                    <button
                      disabled={!provider.awayOdds}
                      onClick={() => handleBetSelect(provider.id, 'away')}
                      className={cn(
                        'px-3 py-1.5 rounded-md font-semibold text-sm transition-all min-w-[60px]',
                        provider.awayOdds
                          ? selectedProviderId === provider.id && selectedBet === 'away'
                            ? 'bg-accent-primary text-white border-2 border-accent-primary ring-2 ring-accent-primary/30'
                            : 'bg-bg-tertiary text-text-primary border border-border hover:border-accent-primary/50 hover:bg-accent-primary/10 cursor-pointer'
                          : 'bg-bg-tertiary/50 text-text-muted cursor-not-allowed'
                      )}
                    >
                      {formatOdds(provider.awayOdds)}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Best Odds Summary */}
            {homeOdds && (() => {
              const bestProvider = providers.reduce((best, p) => {
                const score = (p.homeOdds || 0) + (p.drawOdds || 0) + (p.awayOdds || 0)
                const bestScore = (best.homeOdds || 0) + (best.drawOdds || 0) + (best.awayOdds || 0)
                return score > bestScore ? p : best
              }, providers[0])
              return (
              <div className="mt-3 px-3 py-2 bg-accent-primary/10 rounded-lg border border-accent-primary/20">
                <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs">
                  <span className="text-text-secondary">Mejor:</span>
                  <Badge variant="success">{bestProvider.name}</Badge>
                  <span className="text-text-primary">
                    {event.homeTeam.shortName}: <strong>{formatOdds(bestHome)}</strong>
                  </span>
                  {hasDraw && (
                    <span className="text-text-primary">
                      X: <strong>{formatOdds(bestDraw)}</strong>
                    </span>
                  )}
                  <span className="text-text-primary">
                    {event.awayTeam.shortName}: <strong>{formatOdds(bestAway)}</strong>
                  </span>
                </div>
              </div>
              )
            })()}
          </div>

          {/* Footer */}
          <div className="px-4 pb-4 pt-3 border-t border-border">
            {selectedBet && selectedProviderId && (
              <div className="flex items-center justify-between mb-3 px-3 py-2 rounded-lg bg-accent-primary/10 border border-accent-primary/20">
                <div className="flex items-center gap-2">
                  <SportsbookLogo providerId={selectedProviderId} size="xs" />
                  <div>
                    <p className="text-[10px] text-text-tertiary">
                      {providers.find(p => p.id === selectedProviderId)?.name} &middot; Tu seleccion
                    </p>
                    <p className="text-xs font-semibold text-text-primary">
                      {selectedBet === 'home' ? event.homeTeam.shortName || event.homeTeam.name : selectedBet === 'away' ? event.awayTeam.shortName || event.awayTeam.name : 'Empate'}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[10px] text-text-tertiary">Pago potencial</p>
                  <p className="text-sm font-bold text-accent-success">
                    {formatOdds(selectedBet === 'home'
                      ? providers.find(p => p.id === selectedProviderId)?.homeOdds ?? null
                      : selectedBet === 'away'
                        ? providers.find(p => p.id === selectedProviderId)?.awayOdds ?? null
                        : providers.find(p => p.id === selectedProviderId)?.drawOdds ?? null
                    )}
                  </p>
                </div>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Button
                onClick={() => {
                  onClose()
                  router.push(`/event/${event.id}`)
                }}
                variant="secondary"
                className="flex-1 flex items-center justify-center gap-1.5 text-xs"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Todos los Mercados
              </Button>
              <a
                href={getBetUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  'flex-1 px-4 py-2 rounded-lg font-semibold text-sm flex items-center justify-center gap-2 transition-all',
                  selectedProviderId
                    ? 'bg-gradient-to-r from-accent-success to-accent-success/80 text-white hover:shadow-lg hover:shadow-accent-success/25 hover:scale-[1.02] active:scale-[0.98]'
                    : 'bg-bg-tertiary text-text-tertiary'
                )}
              >
                {selectedProviderId
                  ? `Apostar en ${providers.find(p => p.id === selectedProviderId)?.name}`
                  : 'Selecciona una cuota'}
                {selectedProviderId && <ExternalLink className="w-3.5 h-3.5" />}
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Bottom Sheet */}
      <div
        ref={sheetRef}
        data-tour="tour-modal-content"
        className={cn(
          'md:hidden absolute bottom-0 left-0 right-0 bg-bg-primary rounded-t-3xl',
          'transform transition-transform duration-300 ease-out',
          'max-h-[90vh] overflow-hidden flex flex-col',
          !isDragging && 'transition-transform'
        )}
        style={{
          transform: `translateY(${dragY}px)`,
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {/* Drag Handle */}
        <div className="flex justify-center pt-3 pb-2">
          <div className="w-10 h-1 bg-bg-elevated rounded-full" />
        </div>

        {/* Header */}
        <div className="relative px-3 xs:px-4 pb-3 xs:pb-4 border-b border-border">
          <div className="flex items-center justify-between mb-2 xs:mb-3">
            <div className="flex items-center gap-1.5 xs:gap-2">
              <Badge variant={event.status === 'live' ? 'live' : 'default'} size="sm">
                {event.status === 'live' ? 'EN VIVO' : event.league.shortName}
              </Badge>
              {event.status !== 'live' && (
                <span className="text-text-tertiary text-xs flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {getRelativeTime(new Date(event.startTime))}
                </span>
              )}
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-full bg-bg-elevated border border-border text-text-primary active:scale-90 transition-transform shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Teams - Compact */}
          <div className="flex items-center justify-between gap-1.5 xs:gap-2">
            <div className="flex-1 flex items-center gap-1.5 xs:gap-2 min-w-0">
              {getTeamLogo(event.homeTeam.name, event.league.name) ? (
                <img src={getTeamLogo(event.homeTeam.name, event.league.name)!} alt={event.homeTeam.name} className="w-8 h-8 xs:w-10 xs:h-10 object-contain shrink-0" />
              ) : (
                <div className="w-8 h-8 xs:w-10 xs:h-10 bg-bg-tertiary rounded-full flex items-center justify-center text-xs xs:text-sm font-bold text-text-primary shrink-0">
                  {event.homeTeam.shortName?.substring(0, 2) || event.homeTeam.name.substring(0, 2)}
                </div>
              )}
              <p className="font-medium text-text-primary text-xs xs:text-sm truncate">
                {event.homeTeam.shortName || event.homeTeam.name}
              </p>
            </div>

            <span className="text-base xs:text-lg font-bold text-text-tertiary px-1 xs:px-2 shrink-0">vs</span>

            <div className="flex-1 flex items-center justify-end gap-1.5 xs:gap-2 min-w-0">
              <p className="font-medium text-text-primary text-xs xs:text-sm truncate text-right">
                {event.awayTeam.shortName || event.awayTeam.name}
              </p>
              {getTeamLogo(event.awayTeam.name, event.league.name) ? (
                <img src={getTeamLogo(event.awayTeam.name, event.league.name)!} alt={event.awayTeam.name} className="w-8 h-8 xs:w-10 xs:h-10 object-contain shrink-0" />
              ) : (
                <div className="w-8 h-8 xs:w-10 xs:h-10 bg-bg-tertiary rounded-full flex items-center justify-center text-xs xs:text-sm font-bold text-text-primary shrink-0">
                  {event.awayTeam.shortName?.substring(0, 2) || event.awayTeam.name.substring(0, 2)}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <div className="p-3 xs:p-4">
            <div className="flex items-center justify-between mb-2.5 xs:mb-3">
              <div className="flex items-center gap-1.5 xs:gap-2">
                <TrendingUp className="w-3.5 h-3.5 xs:w-4 xs:h-4 text-accent-primary" />
                <h3 className="font-semibold text-text-primary text-xs xs:text-sm">Comparar Cuotas</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-text-secondary">Apuesta:</span>
                <div
                  className={cn(
                    'relative rounded-md',
                    !betAmountTouched && 'animate-bet-nudge ring-1 ring-accent-primary/60'
                  )}
                >
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-text-tertiary pointer-events-none">$</span>
                  <input
                    type="number"
                    value={betAmount}
                    onChange={(e) => {
                      setBetAmount(Math.max(0, Number(e.target.value)))
                      setBetAmountTouched(true)
                    }}
                    onFocus={() => setBetAmountTouched(true)}
                    className="w-20 pl-5 pr-1.5 py-1 rounded-md bg-bg-tertiary border border-border text-text-primary text-xs text-right focus:outline-none focus:ring-2 focus:ring-accent-primary/50"
                  />
                </div>
              </div>
            </div>

            {/* Mobile Table Header */}
            <div className="flex items-center gap-1.5 xs:gap-2 mb-2 px-1.5 xs:px-2">
              <div className="w-16 xs:w-20 text-[10px] xs:text-xs font-medium text-text-tertiary">Casa</div>
              <div className={cn('flex-1 flex', hasDraw ? 'justify-between' : 'justify-around')}>
                <div className="text-xs font-medium text-text-tertiary text-center w-14">
                  {event.homeTeam.shortName?.substring(0, 3) || '1'}
                </div>
                {hasDraw && (
                  <div className="text-xs font-medium text-text-tertiary text-center w-14">X</div>
                )}
                <div className="text-xs font-medium text-text-tertiary text-center w-14">
                  {event.awayTeam.shortName?.substring(0, 3) || '2'}
                </div>
              </div>
            </div>

            {/* Provider Rows - Mobile */}
            <div className="space-y-1.5 xs:space-y-2">
              {providers.map((provider) => (
                <div
                  key={provider.id}
                  className={cn(
                    'flex items-center gap-1.5 xs:gap-2 p-2 xs:p-2.5 rounded-lg border',
                    'bg-bg-secondary border-border',
                    provider.id === providers[0].id && 'ring-1 ring-yellow-400 border-yellow-400/60 shadow-[0_0_12px_rgba(234,179,8,0.3)] bg-gradient-to-r from-yellow-500/10 via-bg-secondary to-yellow-500/10'
                  )}
                >
                  {/* Provider */}
                  <div className="w-16 xs:w-20 flex items-center gap-1.5 min-w-0">
                    <SportsbookLogo providerId={provider.id} size="xs" />
                    <span className="text-[10px] xs:text-xs font-medium text-text-primary truncate">
                      {provider.name}
                    </span>
                  </div>

                  {/* Odds */}
                  <div className={cn('flex-1 flex', hasDraw ? 'justify-between' : 'justify-around')}>
                    <button
                      onClick={() => handleBetSelect(provider.id, 'home')}
                      className={cn(
                        'w-12 xs:w-14 py-1 xs:py-1.5 rounded-md xs:rounded-lg font-semibold text-xs xs:text-sm transition-all',
                        selectedProviderId === provider.id && selectedBet === 'home'
                          ? 'bg-accent-primary text-white ring-2 ring-accent-primary/30'
                          : 'bg-bg-tertiary text-text-primary active:scale-95 active:bg-accent-primary/20'
                      )}
                    >
                      {formatOdds(provider.homeOdds)}
                    </button>

                    {hasDraw && (
                      <button
                        onClick={() => handleBetSelect(provider.id, 'draw')}
                        className={cn(
                          'w-12 xs:w-14 py-1 xs:py-1.5 rounded-md xs:rounded-lg font-semibold text-xs xs:text-sm transition-all',
                          selectedProviderId === provider.id && selectedBet === 'draw'
                            ? 'bg-accent-primary text-white ring-2 ring-accent-primary/30'
                            : 'bg-bg-tertiary text-text-primary active:scale-95 active:bg-accent-primary/20'
                        )}
                      >
                        {formatOdds(provider.drawOdds)}
                      </button>
                    )}

                    <button
                      onClick={() => handleBetSelect(provider.id, 'away')}
                      className={cn(
                        'w-12 xs:w-14 py-1 xs:py-1.5 rounded-md xs:rounded-lg font-semibold text-xs xs:text-sm transition-all',
                        selectedProviderId === provider.id && selectedBet === 'away'
                          ? 'bg-accent-primary text-white ring-2 ring-accent-primary/30'
                          : 'bg-bg-tertiary text-text-primary active:scale-95 active:bg-accent-primary/20'
                      )}
                    >
                      {formatOdds(provider.awayOdds)}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* All Markets Link - Mobile */}
            <button
              onClick={() => {
                onClose()
                router.push(`/event/${event.id}`)
              }}
              className="mt-4 w-full py-2.5 rounded-xl border border-border bg-bg-secondary hover:bg-bg-tertiary transition-colors flex items-center justify-center gap-2 text-xs xs:text-sm font-medium text-text-secondary"
            >
              <BarChart3 className="w-3.5 h-3.5 xs:w-4 xs:h-4" />
              Ver Todos los Mercados
            </button>
          </div>
        </div>

        {/* Footer - Fixed */}
        <div className="px-3 xs:px-4 pb-4 pt-3 bg-gradient-to-t from-bg-secondary to-bg-primary border-t border-border safe-area-bottom">
          {selectedBet && selectedProviderId && (
            <div className="flex items-center justify-between mb-2.5 px-2.5 py-2 rounded-lg bg-accent-primary/10 border border-accent-primary/20">
              <div className="flex items-center gap-2">
                <SportsbookLogo providerId={selectedProviderId} size="xs" />
                <div>
                  <p className="text-[10px] text-text-tertiary">
                    {providers.find(p => p.id === selectedProviderId)?.name} &middot; Tu seleccion
                  </p>
                  <p className="text-xs font-semibold text-text-primary">
                    {selectedBet === 'home' ? event.homeTeam.shortName || event.homeTeam.name : selectedBet === 'away' ? event.awayTeam.shortName || event.awayTeam.name : 'Empate'}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[10px] text-text-tertiary">Pago potencial</p>
                <p className="text-sm xs:text-base font-bold text-accent-success">
                  {formatOdds(selectedBet === 'home'
                    ? providers.find(p => p.id === selectedProviderId)?.homeOdds ?? null
                    : selectedBet === 'away'
                      ? providers.find(p => p.id === selectedProviderId)?.awayOdds ?? null
                      : providers.find(p => p.id === selectedProviderId)?.drawOdds ?? null
                  )}
                </p>
              </div>
            </div>
          )}
          <a
            href={getBetUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              'w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all',
              selectedProviderId
                ? 'bg-gradient-to-r from-accent-success to-accent-success/80 text-white active:scale-[0.98] shadow-lg shadow-accent-success/20'
                : 'bg-bg-tertiary text-text-tertiary'
            )}
          >
            {selectedProviderId
              ? `Apostar en ${providers.find(p => p.id === selectedProviderId)?.name}`
              : 'Selecciona una cuota'}
            {selectedProviderId && <ExternalLink className="w-3.5 h-3.5" />}
          </a>
        </div>
      </div>
    </div>
  )
}

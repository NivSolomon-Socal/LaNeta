'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { cn, formatDate, getRelativeTime } from '@/lib/utils'
import { Event, Provider } from '@/types'
import { Badge } from '@/components/atoms/Badge'
import { OddsCell } from '@/components/atoms/OddsCell'
import { SportsbookLogo } from '@/components/atoms/SportsbookLogo'
import { TeamVsDisplay } from '@/components/molecules/TeamDisplay'
import { getSportConfig } from '@/config/sports'
import { hasDraw as sportHasDraw } from '@/utils/sports'
import { getLeagueImage } from '@/utils/leagueImages'
import { getWinnerOddsIfBest, generateCompetitorOdds, isWinnerBestForEvent } from '@/utils/competitorOdds'
import { ChevronRight, MapPin, Flame, DollarSign, ChevronDown, ExternalLink, BookOpen } from 'lucide-react'
import { WatchButton } from '@/components/atoms/WatchButton'
import { LANETA_TO_CALIENTE } from '@/services/caliente'
import { useTrackingParams } from '@/hooks/useTrackingParams'

const CALIENTE_BASE_URL = process.env.NEXT_PUBLIC_CALIENTE_BASE_URL 

const WINNER_TRACKING_URL =
  process.env.NEXT_PUBLIC_WINNER_TRACKING_URL || 'https://www.winner.mx'

const PROVIDER_LINKS: Record<string, string> = {
  caliente: CALIENTE_BASE_URL || '',
  winnermx: WINNER_TRACKING_URL,
  codere: 'https://www.codere.mx',
  betway: 'https://www.betway.mx',
  bet365: 'https://www.bet365.mx',
  pinnacle: 'https://www.pinnacle.com',
  playdoit: 'https://www.playdoit.mx',
  betano: 'https://www.betano.mx',
  betmexico: 'https://www.betmexico.mx',
  betmaster: 'https://www.betmaster.com',
  draftea: 'https://www.draftea.com',
  novibet: 'https://www.novibet.mx',
  afun: 'https://www.afun.com',
  winpot: 'https://www.winpot.mx',
}

interface EventCardProps {
  event: Event
  providers: Provider[]
  variant?: 'compact' | 'featured'
  onCompareClick?: () => void
  className?: string
}

export function EventCard({
  event,
  providers,
  variant = 'compact',
  onCompareClick,
  className,
}: EventCardProps) {
  const [betAmount, setBetAmount] = useState<string>('1000')
  const [showBetCalc, setShowBetCalc] = useState(true)
  const isWinnerBest = isWinnerBestForEvent(event.id, event.sport)
  const [selectedProvider, setSelectedProvider] = useState<string>(isWinnerBest ? 'winnermx' : 'caliente')
  const [isProviderOpen, setIsProviderOpen] = useState(false)
  const providerRef = useRef<HTMLDivElement>(null)
  const { appendTrackingParams } = useTrackingParams()

  useEffect(() => {
    if (!isProviderOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (providerRef.current && !providerRef.current.contains(e.target as Node)) {
        setIsProviderOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isProviderOpen])
  const sportConfig = getSportConfig(event.sport)
  const market = event.markets.find((m) => m.marketId === '1x2')

  // Base Caliente odds
  const calienteHome = market?.outcomes?.home?.odds?.caliente?.value ?? null
  const calienteDraw = market?.outcomes?.draw?.odds?.caliente?.value ?? null
  const calienteAway = market?.outcomes?.away?.odds?.caliente?.value ?? null
  const winnerOdds = getWinnerOddsIfBest(event.id, event.sport, calienteHome, calienteDraw, calienteAway)

  // Get odds for the selected provider (same calculation as OddsComparisonModal)
  const getProviderOdds = (providerId: string): { home: number | null; draw: number | null; away: number | null } => {
    if (providerId === 'caliente') {
      return { home: calienteHome, draw: calienteDraw, away: calienteAway }
    }
    // Generate competitor odds with deterministic seed (same as modal)
    let seed = 0
    const key = `${event.id}:${providerId}`
    for (let i = 0; i < key.length; i++) {
      seed = ((seed << 5) - seed) + key.charCodeAt(i)
      seed |= 0
    }
    const boost = providerId === 'winnermx' && isWinnerBestForEvent(event.id, event.sport)
    return generateCompetitorOdds(calienteHome, calienteDraw, calienteAway, boost, seed)
  }

  const providerOdds = getProviderOdds(selectedProvider)

  const makeOddsResult = (outcomeId: string, value: number | null) => {
    if (value === null) return null
    const name = outcomeId === 'home' ? market?.outcomes?.home?.name : outcomeId === 'away' ? market?.outcomes?.away?.name : market?.outcomes?.draw?.name
    const calienteByOutcome: Record<string, number | null> = { home: calienteHome, draw: calienteDraw, away: calienteAway }
    return {
      providerId: selectedProvider,
      odds: { value, isBest: false, movement: 'stable' as const, lastUpdated: new Date() },
      name: name || '',
      // Following always uses Caliente's real price: other bookmakers' odds here are
      // generated (getProviderOdds), and alerts compare against Caliente's feed.
      calienteValue: calienteByOutcome[outcomeId] ?? null,
    }
  }

  const homeOdds = makeOddsResult('home', providerOdds.home)
  const awayOdds = makeOddsResult('away', providerOdds.away)

  const hasDraw = sportHasDraw(event.sport)
  const drawOdds = hasDraw ? makeOddsResult('draw', providerOdds.draw) : null

  const formatProbability = (odds: number) => `${(100 / odds).toFixed(0)}%`
  const parsedBet = parseFloat(betAmount) || 0
  const formatWinning = (odds: number) => (parsedBet * odds).toFixed(2)

  const leagueImage = getLeagueImage(event.league.name)

  // Build the bet URL based on selected provider
  const getBetUrl = () => {
    const baseUrl = selectedProvider === 'caliente'
      ? `${CALIENTE_BASE_URL}&ev_id=${event.id}`
      : (PROVIDER_LINKS[selectedProvider] || PROVIDER_LINKS.caliente)
    return appendTrackingParams(baseUrl)
  }

  const selectedProviderData = providers.find((p) => p.id === selectedProvider)

  if (variant === 'featured') {
    const eventStartTime = event.startTime instanceof Date ? event.startTime.toISOString() : String(event.startTime)
    // No code means a sport the alert job doesn't know: no follow button rather than a wrong market.
    const calienteSportCode: string | undefined = LANETA_TO_CALIENTE[event.sport]
    const eventFullName = `${event.homeTeam.name} vs ${event.awayTeam.name}`

    let watchCellIndex = 0
    const renderOddsCell = (
      label: string,
      oddsData: NonNullable<ReturnType<typeof makeOddsResult>>,
    ) => {
      const isFirst = watchCellIndex === 0
      watchCellIndex++
      return (
        <div className="relative bg-bg-tertiary rounded-lg xs:rounded-xl p-1.5 xs:p-2 text-center group/cell">
          {calienteSportCode && oddsData.calienteValue !== null && (
          <div
            {...(isFirst ? { 'data-tour': 'tour-watch-button' } : {})}
            className="absolute top-0.5 right-0.5 z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <WatchButton
              eventId={event.id}
              eventName={eventFullName}
              sportCode={calienteSportCode}
              selectionName={oddsData.name}
              currentOdds={oddsData.calienteValue}
              startTime={eventStartTime}
            />
          </div>
          )}
          <p className="text-[9px] xs:text-[10px] text-text-tertiary mb-0.5 truncate">{label}</p>
          <div className="flex items-center justify-center gap-0.5 mb-0.5">
            <span className="text-sm xs:text-base md:text-lg font-bold text-text-primary font-mono">
              {formatProbability(oddsData.odds.value)}
            </span>
            {oddsData.odds.isBest && (
              <Flame className="w-2.5 h-2.5 xs:w-3 xs:h-3 text-accent-primary" />
            )}
          </div>
          <p className="text-[8px] xs:text-[9px] text-accent-success font-medium">
            x{oddsData.odds.value.toFixed(2)}
          </p>
        </div>
      )
    }

    return (
      <div
        className={cn(
          'relative bg-bg-secondary rounded-2xl border border-border overflow-hidden',
          'hover:border-border-hover transition-all duration-200',
          'group cursor-pointer',
          className
        )}
        onClick={onCompareClick}
      >
        {/* Gradient accent */}
        <div className="absolute top-0 left-0 right-0 h-0.5 md:h-1 bg-gradient-to-r from-accent-primary via-accent-premium to-accent-success" />

        <div className="p-3 xs:p-4 md:p-3">
          {/* Header */}
          <div className="flex items-center justify-between mb-2 xs:mb-2.5">
            <div className="flex items-center gap-1.5 xs:gap-2 min-w-0">
              {leagueImage ? (
                <img src={leagueImage} alt={event.league.name} className="h-4 w-4 object-contain shrink-0" />
              ) : sportConfig ? (
                <span className="text-sm shrink-0">{sportConfig.icon}</span>
              ) : null}
              <span className="text-text-secondary text-[11px] xs:text-xs font-medium truncate">
                {event.league.name}
              </span>
              {event.status === 'live' && (
                <Badge variant="live" size="sm">EN VIVO</Badge>
              )}
            </div>
            <div className="text-right shrink-0">
              {event.status === 'live' ? (
                <span className="text-accent-danger font-semibold text-xs">En curso</span>
              ) : (
                <>
                  <p className="text-text-primary font-medium text-xs">
                    {getRelativeTime(event.startTime)}
                  </p>
                  <p className="text-text-tertiary text-[10px] hidden xs:block">
                    {formatDate(event.startTime)}
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Teams */}
          <TeamVsDisplay
            homeTeam={event.homeTeam}
            awayTeam={event.awayTeam}
            size="sm"
            league={event.league.name}
            className="mb-2.5 xs:mb-3"
          />

          {/* Odds grid */}
          <div className={cn("grid gap-1.5", hasDraw ? "grid-cols-3" : "grid-cols-2")}>
            {homeOdds && renderOddsCell(event.homeTeam.shortName, homeOdds)}
            {drawOdds && renderOddsCell('Empate', drawOdds)}
            {awayOdds && renderOddsCell(event.awayTeam.shortName, awayOdds)}
          </div>

          {/* Bet Calculator - collapsible */}
          <div className="mt-2" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setShowBetCalc(!showBetCalc)}
              className="flex items-center gap-1 text-[10px] xs:text-xs text-text-tertiary hover:text-text-secondary transition-colors"
            >
              <DollarSign className="w-3 h-3" />
              Calculadora
              <ChevronDown className={cn("w-3 h-3 transition-transform", showBetCalc && "rotate-180")} />
            </button>

            {showBetCalc && (
              <div className="mt-1.5 space-y-1.5">
                <div className="relative">
                  <DollarSign className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-tertiary" />
                  <input
                    type="number"
                    min="0"
                    value={betAmount}
                    max="1000000"
                    onChange={(e) => {
                      const val = e.target.value
                      if (val === '' || (Number(val) >= 0 && Number(val) <= 1000000)) {
                        setBetAmount(val)
                      }
                    }}
                    className="w-full pl-7 pr-3 py-1.5 bg-bg-tertiary border border-border rounded-lg text-xs text-text-primary placeholder:text-text-tertiary focus:outline-none focus:ring-1 focus:ring-accent-primary focus:border-accent-primary font-mono"
                  />
                </div>

                {parsedBet > 0 && (
                  <div className={cn("grid gap-1", hasDraw ? "grid-cols-3" : "grid-cols-2")}>
                    {homeOdds && (
                      <div className="bg-accent-success/10 rounded-md p-1 text-center">
                        <p className="text-[8px] text-text-tertiary truncate">{event.homeTeam.shortName}</p>
                        <p className="text-[10px] xs:text-xs font-bold text-accent-success font-mono">
                          ${formatWinning(homeOdds.odds.value)}
                        </p>
                      </div>
                    )}
                    {drawOdds && (
                      <div className="bg-accent-success/10 rounded-md p-1 text-center">
                        <p className="text-[8px] text-text-tertiary">Empate</p>
                        <p className="text-[10px] xs:text-xs font-bold text-accent-success font-mono">
                          ${formatWinning(drawOdds.odds.value)}
                        </p>
                      </div>
                    )}
                    {awayOdds && (
                      <div className="bg-accent-success/10 rounded-md p-1 text-center">
                        <p className="text-[8px] text-text-tertiary truncate">{event.awayTeam.shortName}</p>
                        <p className="text-[10px] xs:text-xs font-bold text-accent-success font-mono">
                          ${formatWinning(awayOdds.odds.value)}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Provider Selector & CTA */}
          <div className="mt-2 xs:mt-2.5 flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {/* Provider selector */}
            <div ref={providerRef} className="relative flex-1 min-w-0 basis-full xs:basis-0">
              <button
                onClick={() => setIsProviderOpen(!isProviderOpen)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 xs:py-2 bg-bg-tertiary border border-border rounded-lg text-sm transition-all hover:border-border-hover tap-none active:scale-[0.98]"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <div
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: selectedProviderData?.color }}
                  />
                  <span className="text-text-primary text-xs font-medium truncate">
                    {selectedProviderData?.name || 'Caliente'}
                  </span>
                </div>
                <ChevronDown className={cn(
                  "w-3 h-3 text-text-tertiary transition-transform shrink-0 ml-1",
                  isProviderOpen && "rotate-180"
                )} />
              </button>

              {isProviderOpen && (
                <div className="absolute z-20 bottom-full left-0 right-0 mb-1 bg-bg-secondary border border-border rounded-lg shadow-lg max-h-40 overflow-y-auto">
                  {providers.filter(p => p.isActive).sort((a, b) => {
                    // Put Winner.mx first when it has better odds
                    if (winnerOdds) {
                      if (a.id === 'winnermx') return -1
                      if (b.id === 'winnermx') return 1
                    }
                    return 0
                  }).map((provider) => (
                    <button
                      key={provider.id}
                      onClick={() => {
                        setSelectedProvider(provider.id)
                        setIsProviderOpen(false)
                      }}
                      className={cn(
                        "w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-bg-tertiary",
                        selectedProvider === provider.id && "bg-bg-tertiary text-accent-primary"
                      )}
                    >
                      <div
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: provider.color }}
                      />
                      <span className={cn(
                        "text-text-secondary",
                        selectedProvider === provider.id && "text-accent-primary font-medium"
                      )}>
                        {provider.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Action buttons */}
            <a
              href={getBetUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2 xs:px-3 py-1.5 xs:py-2 bg-accent-success/15 hover:bg-accent-success/25 rounded-lg text-accent-success font-medium text-[11px] xs:text-xs transition-all duration-150 flex items-center gap-1 tap-none active:scale-[0.97]"
            >
              Apostar
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              onClick={onCompareClick}
              className="px-2 xs:px-3 py-1.5 xs:py-2 bg-bg-tertiary hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-accent-primary font-medium text-[11px] xs:text-xs transition-all duration-150 flex items-center gap-1 tap-none active:scale-[0.97]"
            >
              Comparar
              <ChevronRight className="w-3 h-3" />
            </button>
            <Link
              href={`/event/${event.id}`}
              onClick={(e) => e.stopPropagation()}
              className="px-2 xs:px-3 py-1.5 xs:py-2 bg-orange-500/15 hover:bg-orange-500/25 rounded-lg text-orange-500 font-medium text-[11px] xs:text-xs transition-all duration-150 flex items-center gap-1 tap-none active:scale-[0.97]"
            >
              Mercados
              <ChevronRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // Compact variant - Enhanced for mobile
  return (
    <div
      className={cn(
        'bg-bg-secondary rounded-xl border border-border p-2.5 xs:p-3 md:p-4',
        'hover:border-border-hover transition-all duration-200',
        'cursor-pointer group',
        'active:scale-[0.98]', // Touch feedback
        className
      )}
      onClick={onCompareClick}
    >
      {/* Header */}
      <div className="flex items-center justify-between mb-2 md:mb-3">
        <div className="flex items-center gap-1.5 xs:gap-2 min-w-0">
          {leagueImage ? (
            <img src={leagueImage} alt={event.league.shortName} className="h-4 w-4 object-contain shrink-0" />
          ) : sportConfig ? (
            <span className="text-sm shrink-0">{sportConfig.icon}</span>
          ) : null}
          <span className="text-text-secondary text-[11px] xs:text-xs truncate">
            {event.league.shortName}
          </span>
          {event.status === 'live' && (
            <Badge variant="live" size="sm">LIVE</Badge>
          )}
        </div>
        <span className="text-text-tertiary text-[11px] xs:text-xs shrink-0 ml-2">
          {event.status === 'live' ? 'En vivo' : getRelativeTime(event.startTime)}
        </span>
      </div>

      {/* Teams & Odds */}
      <div className="flex items-center gap-2 xs:gap-3">
        {/* Team Names */}
        <div className="flex-1 min-w-0 space-y-0.5">
          <p className="font-medium text-text-primary text-xs xs:text-sm truncate">
            {event.homeTeam.shortName}
          </p>
          <p className="font-medium text-text-primary text-xs xs:text-sm truncate">
            {event.awayTeam.shortName}
          </p>
        </div>

        {/* Odds with Sportsbook indicator */}
        <div className="flex items-center gap-1 xs:gap-1.5">
          {homeOdds && (
            <div className="text-center">
              <div
                className={cn(
                  'px-1.5 xs:px-2.5 py-1 xs:py-1.5 rounded-md xs:rounded-lg bg-bg-tertiary min-w-[42px] xs:min-w-[52px]',
                  homeOdds.odds.isBest && 'bg-accent-success/10 ring-1 ring-accent-success/50'
                )}
              >
                <span className="text-xs xs:text-sm font-bold font-mono text-text-primary">
                  {formatProbability(homeOdds.odds.value)}
                </span>
                <p className="text-[8px] xs:text-[9px] text-accent-success font-medium">
                  x{homeOdds.odds.value.toFixed(2)}
                </p>
              </div>
              <SportsbookLogo
                providerId={homeOdds.providerId}
                shortName={providers.find((p) => p.id === homeOdds.providerId)?.shortName}
                size="xs"
                className="justify-center mt-0.5"
              />
            </div>
          )}

          {drawOdds && (
            <div className="text-center">
              <div
                className={cn(
                  'px-1.5 xs:px-2.5 py-1 xs:py-1.5 rounded-md xs:rounded-lg bg-bg-tertiary min-w-[42px] xs:min-w-[52px]',
                  drawOdds.odds.isBest && 'bg-accent-success/10 ring-1 ring-accent-success/50'
                )}
              >
                <span className="text-xs xs:text-sm font-bold font-mono text-text-primary">
                  {formatProbability(drawOdds.odds.value)}
                </span>
                <p className="text-[8px] xs:text-[9px] text-accent-success font-medium">
                  x{drawOdds.odds.value.toFixed(2)}
                </p>
              </div>
              <SportsbookLogo
                providerId={drawOdds.providerId}
                shortName={providers.find((p) => p.id === drawOdds.providerId)?.shortName}
                size="xs"
                className="justify-center mt-0.5"
              />
            </div>
          )}

          {awayOdds && (
            <div className="text-center">
              <div
                className={cn(
                  'px-1.5 xs:px-2.5 py-1 xs:py-1.5 rounded-md xs:rounded-lg bg-bg-tertiary min-w-[42px] xs:min-w-[52px]',
                  awayOdds.odds.isBest && 'bg-accent-success/10 ring-1 ring-accent-success/50'
                )}
              >
                <span className="text-xs xs:text-sm font-bold font-mono text-text-primary">
                  {formatProbability(awayOdds.odds.value)}
                </span>
                <p className="text-[8px] xs:text-[9px] text-accent-success font-medium">
                  x{awayOdds.odds.value.toFixed(2)}
                </p>
              </div>
              <SportsbookLogo
                providerId={awayOdds.providerId}
                shortName={providers.find((p) => p.id === awayOdds.providerId)?.shortName}
                size="xs"
                className="justify-center mt-0.5"
              />
            </div>
          )}

          <ChevronRight className="w-3.5 h-3.5 xs:w-4 xs:h-4 text-text-tertiary group-hover:text-accent-primary group-hover:translate-x-0.5 transition-all ml-0.5 xs:ml-1 shrink-0" />
        </div>
      </div>
    </div>
  )
}

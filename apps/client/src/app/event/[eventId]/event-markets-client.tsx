'use client'

import React, { useState, useEffect, useMemo } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { Header } from '@/components/organisms/Header'
import { Footer } from '@/components/organisms/Footer'
import { BottomNav } from '@/components/organisms/BottomNav'
import { getTeamLogo } from '@/utils/teamLogoResolver'
import { getLeagueImage } from '@/utils/leagueImages'
import { CommentSection } from '@/components/organisms/comments'
import { WatchButton } from '@/components/atoms/WatchButton'
import { useTrackingParams } from '@/hooks/useTrackingParams'
import { findMainMarket, listGroups, marketLabel } from '@/lib/event-markets'

const MARKETS_PER_PAGE = 10

const CALIENTE_BASE_URL = process.env.NEXT_PUBLIC_CALIENTE_BASE_URL 

interface Selection {
  seln_id: string
  name: string
  status: string
  hcap_value?: string
  Price: { dec_prc: string; frac_prc: string; us_prc: string; bet_ref: string }
}

interface Market {
  mkt_id: string
  name: string
  mkt_sort: string
  mkt_sort_name: string
  status: string
  disporder: string
  handicap?: string
  Seln: Selection[]
}

interface EventInfo {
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

interface SelectedBet {
  marketId: string
  selectionName: string
  odds: number
  betRef: string
  marketLabel: string
}

interface MarketGroup {
  mkt_sort: string
  name: string
  mkt_sort_name: string
  markets: Market[]
}

interface EventMarketsClientProps {
  event: EventInfo
  markets: Market[]
  initialSearch: string
}

export default function EventMarketsClient({
  event,
  markets,
  initialSearch,
}: EventMarketsClientProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { pageReady } = useNavigationLoader()
  const { appendTrackingParams } = useTrackingParams()

  // Signal page ready on mount (data comes from SSR)
  useEffect(() => {
    pageReady()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [searchInput, setSearchInput] = useState(initialSearch)
  const [searchDebounceTimer, setSearchDebounceTimer] =
    useState<NodeJS.Timeout | null>(null)
  const [displayCount, setDisplayCount] = useState(MARKETS_PER_PAGE)

  // Group markets by mkt_sort
  const marketGroups = useMemo(() => {
    const groupMap = new Map<string, MarketGroup>()
    for (const market of markets) {
      const existing = groupMap.get(market.mkt_sort)
      if (existing) {
        existing.markets.push(market)
      } else {
        groupMap.set(market.mkt_sort, {
          mkt_sort: market.mkt_sort,
          name: market.name,
          mkt_sort_name: market.mkt_sort_name,
          markets: [market],
        })
      }
    }
    return Array.from(groupMap.values()).sort((a, b) => {
      const aOrder = Math.min(
        ...a.markets.map((m) => parseInt(m.disporder || '9999'))
      )
      const bOrder = Math.min(
        ...b.markets.map((m) => parseInt(m.disporder || '9999'))
      )
      return aOrder - bOrder
    })
  }, [markets])

  // Sync search input with server state
  useEffect(() => {
    setSearchInput(initialSearch)
  }, [initialSearch])

  // Reset pagination and expand groups on search change
  useEffect(() => {
    setDisplayCount(MARKETS_PER_PAGE)
    if (initialSearch) {
      setExpandedGroups(new Set(marketGroups.map((g) => g.mkt_sort)))
    } else {
      const first = new Set<string>()
      if (marketGroups.length > 0) first.add(marketGroups[0].mkt_sort)
      setExpandedGroups(first)
    }
  }, [initialSearch, marketGroups])

  // The hero shows markets[0]; list everything else (only that market is skipped, not its group)
  const heroMarketId = !initialSearch && markets.length > 0 ? markets[0].mkt_id : null
  const listedGroups = useMemo(
    () => listGroups(marketGroups, heroMarketId),
    [marketGroups, heroMarketId]
  )
  const visibleGroups = listedGroups.slice(0, displayCount)
  const hasMore = displayCount < listedGroups.length

  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => {
    if (initialSearch) return new Set(marketGroups.map((g) => g.mkt_sort))
    const initial = new Set<string>()
    if (marketGroups.length > 0) initial.add(marketGroups[0].mkt_sort)
    return initial
  })

  const [selectedBet, setSelectedBet] = useState<SelectedBet | null>(null)
  const [betAmount, setBetAmount] = useState('1000')
  const [potentialWinnings, setPotentialWinnings] = useState(0)

  useEffect(() => {
    if (selectedBet && betAmount) {
      setPotentialWinnings((parseFloat(betAmount) || 0) * selectedBet.odds)
    } else {
      setPotentialWinnings(0)
    }
  }, [selectedBet, betAmount])

  const handleSearchChange = (value: string) => {
    setSearchInput(value)
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
    const timer = setTimeout(() => {
      const trimmed = value.trim()
      const params = new URLSearchParams(window.location.search)
      if (trimmed.length >= 2) {
        params.set('search', trimmed)
      } else {
        params.delete('search')
      }
      const query = params.toString()
      router.push(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
    }, 400)
    setSearchDebounceTimer(timer)
  }

  const clearSearch = () => {
    setSearchInput('')
    const params = new URLSearchParams(window.location.search)
    params.delete('search')
    const query = params.toString()
    router.push(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
  }

  const toggleGroup = (mktSort: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      next.has(mktSort) ? next.delete(mktSort) : next.add(mktSort)
      return next
    })
  }

  const handleSelectionClick = (market: Market, selection: Selection) => {
    const marketId = market.mkt_id
    const odds = parseFloat(selection.Price.dec_prc)
    const betRef = selection.Price.bet_ref
    if (
      selectedBet?.marketId === marketId &&
      selectedBet?.selectionName === selection.name
    ) {
      setSelectedBet(null)
    } else {
      setSelectedBet({
        marketId,
        selectionName: selection.name,
        odds,
        betRef,
        marketLabel: marketLabel(market),
      })
    }
  }

  const handleBetAmountChange = (value: string) => {
    if (value === '' || /^\d*\.?\d*$/.test(value)) setBetAmount(value)
  }

  const getSelectionColor = (index: number, total: number) => {
    if (total === 2) return index === 0 ? 'purple' : 'orange'
    if (index === 0) return 'purple'
    if (index === total - 1) return 'orange'
    return 'gray'
  }

  const colorClasses: Record<
    string,
    {
      selected: string
      hover: string
      betBg: string
      input: string
      icon: string
      winnings: string
    }
  > = {
    purple: {
      selected:
        'border-purple-400 shadow-lg shadow-purple-400/30 bg-purple-500/10',
      hover: 'border-border hover:border-purple-400/50 hover:bg-purple-500/5',
      betBg:
        'bg-gradient-to-br from-purple-900/40 to-purple-900/20 dark:border-purple-600 border-purple-300',
      input: 'dark:border-purple-600 border-purple-300 focus:border-purple-400 focus:ring-purple-400/30',
      icon: 'text-purple-500 dark:text-purple-400',
      winnings:
        'bg-gradient-to-r from-purple-500 to-purple-600 shadow-lg shadow-purple-500/30',
    },
    orange: {
      selected:
        'border-orange-400 shadow-lg shadow-orange-400/30 bg-orange-500/10',
      hover: 'border-border hover:border-orange-400/50 hover:bg-orange-500/5',
      betBg:
        'bg-gradient-to-br from-orange-950/30 to-orange-900/15 dark:border-orange-700 border-orange-300',
      input: 'dark:border-orange-700 border-orange-300 focus:border-orange-400 focus:ring-orange-400/20',
      icon: 'text-orange-500 dark:text-orange-400',
      winnings:
        'bg-gradient-to-r from-orange-500 to-orange-600 shadow-lg shadow-orange-500/30',
    },
    gray: {
      selected:
        'border-gray-400 shadow-lg shadow-gray-400/30 bg-gray-500/10',
      hover: 'border-border hover:border-gray-400/50 hover:bg-gray-500/5',
      betBg:
        'bg-gradient-to-br from-gray-800/30 to-gray-900/15 dark:border-gray-600 border-gray-300',
      input: 'dark:border-gray-600 border-gray-300 focus:border-gray-400 focus:ring-gray-400/20',
      icon: 'text-gray-500 dark:text-gray-400',
      winnings: 'bg-gradient-to-r from-gray-500 to-gray-600',
    },
  }

  const getSelectedBetColor = (): string => {
    if (!selectedBet) return 'purple'
    for (const market of markets) {
      if (market.mkt_id !== selectedBet.marketId) continue
      const seln = Array.isArray(market.Seln) ? market.Seln : [market.Seln]
      const idx = seln.findIndex((s) => s.name === selectedBet.selectionName)
      if (idx >= 0) return getSelectionColor(idx, seln.length)
    }
    return 'purple'
  }

  const betColor = getSelectedBetColor()

  const homeLogo = getTeamLogo(event.homeTeam, event.league)
  const awayLogo = getTeamLogo(event.awayTeam, event.league)
  const leagueImage = getLeagueImage(event.league)

  // Hero section: the first market
  const heroMarket = markets.length > 0 ? markets[0] : null
  const heroSelections = heroMarket
    ? Array.isArray(heroMarket.Seln)
      ? heroMarket.Seln
      : [heroMarket.Seln]
    : []
  // The market odds alerts watch: the server's main-market rule, shared with core. While
  // searching the list is filtered, so only a real main-type market counts.
  const followMarketId =
    findMainMarket(markets, event.sportCode, { fallback: !initialSearch })?.mkt_id ?? null

  const renderSelections = (market: Market, compact?: boolean) => {
    const selections = Array.isArray(market.Seln)
      ? market.Seln
      : [market.Seln]
    return (
      <div
        className="grid gap-1.5 xs:gap-2"
        style={{
          gridTemplateColumns: `repeat(${Math.min(selections.length, 3)}, minmax(0, 1fr))`,
        }}
      >
        {selections.map((selection, idx) => {
          const odds = parseFloat(selection.Price.dec_prc)
          const probability = odds > 0 ? (1 / odds) * 100 : 0
          const color = getSelectionColor(idx, selections.length)
          const isSelected =
            selectedBet?.marketId === market.mkt_id &&
            selectedBet?.selectionName === selection.name

          return (
            // WatchButton is a sibling of the selection <button>, not a child:
            // a <button> inside a <button> is invalid HTML and breaks hydration.
            <div key={selection.seln_id} className="group/sel relative">
              <button
                onClick={() => handleSelectionClick(market, selection)}
                className={`relative w-full h-full overflow-hidden rounded-lg xs:rounded-xl transition-all duration-300 active:scale-[0.97] touch-manipulation border-2 ${
                  compact ? 'p-1.5 xs:p-2.5' : 'p-2 xs:p-3 sm:p-4'
                } ${
                  isSelected
                    ? colorClasses[color].selected
                    : colorClasses[color].hover
                }`}
                disabled={odds === 0}
              >
                <div className="absolute inset-0 bg-gradient-to-b from-white/[0.03] dark:from-white/[0.03] from-black/[0.03] to-transparent pointer-events-none" />
                <div className="relative">
                  <div
                    className={`font-bold mb-1 xs:mb-1.5 truncate uppercase tracking-wider text-text-secondary ${
                      compact
                        ? 'text-[8px] xs:text-[10px]'
                        : 'text-[9px] xs:text-[10px] sm:text-xs'
                    }`}
                  >
                    {selection.name}
                  </div>
                  {odds > 0 ? (
                    <>
                      <div
                        className={`font-black mb-0.5 xs:mb-1 leading-none tracking-tight ${
                          compact
                            ? 'text-base xs:text-xl'
                            : 'text-xl xs:text-2xl sm:text-4xl'
                        }`}
                      >
                        <span className="text-green-400">
                          $
                          {(1000 * odds).toLocaleString('en-US', {
                            maximumFractionDigits: 0,
                          })}
                        </span>
                      </div>
                      <div
                        className={`font-semibold text-text-muted ${
                          compact
                            ? 'text-[8px] xs:text-[9px]'
                            : 'text-[8px] xs:text-[10px] sm:text-xs'
                        }`}
                      >
                        {probability.toFixed(0)}% &middot; {odds.toFixed(2)}
                      </div>
                    </>
                  ) : (
                    <div className="text-lg font-bold text-text-muted">N/A</div>
                  )}
                </div>
              </button>
              {/* Odds alerts match by selection name in the main market only */}
              {market.mkt_id === followMarketId && (
              <div className="absolute top-1.5 right-1.5 z-10 opacity-0 group-hover/sel:opacity-100 transition-opacity duration-150">
                <WatchButton
                  eventId={event.ev_id}
                  eventName={event.name}
                  sportCode={event.sportCode}
                  selectionName={selection.name}
                  currentOdds={odds}
                  startTime={event.start_time}
                  size={compact ? 'sm' : 'md'}
                />
              </div>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-bg-primary text-text-primary">
      <Header />

      {/* HERO SECTION */}
      <div className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-green-900/20 via-green-900/5 dark:to-black to-white" />
        <div className="absolute left-0 top-1/2 -translate-y-1/2 w-64 h-64 bg-purple-500/10 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute right-0 top-1/2 -translate-y-1/2 w-64 h-64 bg-orange-500/10 rounded-full blur-[100px] pointer-events-none" />

        <div className="relative max-w-3xl mx-auto px-3 xs:px-4 pt-4 xs:pt-6 pb-6 xs:pb-8">
          {/* Top bar */}
          <div className="flex items-center justify-between gap-2 mb-4 xs:mb-6">
            <button
              onClick={() => router.back()}
              className="inline-flex items-center gap-1.5 text-xs xs:text-sm font-semibold text-text-secondary hover:text-text-primary bg-bg-secondary hover:bg-bg-tertiary border border-border hover:border-border-hover rounded-lg px-2 xs:px-3 py-1.5 transition-all flex-shrink-0"
            >
              <svg
                className="h-3.5 w-3.5 xs:h-4 xs:w-4"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"
                />
              </svg>
              <span className="hidden xs:inline">Volver</span>
            </button>
            <div className="flex items-center gap-1.5 xs:gap-2 min-w-0">
              <div className="inline-flex items-center gap-1.5 xs:gap-2 px-2 xs:px-3 py-1.5 rounded-full bg-bg-secondary border border-border min-w-0">
                {leagueImage && (
                  <img src={leagueImage} alt={event.league} className="h-4 w-4 xs:h-5 xs:w-5 object-contain flex-shrink-0" />
                )}
                <span className="text-[10px] xs:text-xs font-semibold text-text-secondary truncate">
                  {event.league}
                </span>
              </div>
              {event.isLive && (
                <span className="inline-flex items-center gap-1 xs:gap-1.5 px-2 xs:px-3 py-1.5 rounded-full bg-red-600 text-white text-[10px] xs:text-xs font-bold shadow-lg shadow-red-600/40 flex-shrink-0">
                  <span className="h-1.5 w-1.5 xs:h-2 xs:w-2 rounded-full bg-white animate-pulse" />
                  EN VIVO
                </span>
              )}
            </div>
          </div>

          {/* Matchup display */}
          <div className="flex items-center justify-center gap-3 xs:gap-5 sm:gap-10 mb-4 xs:mb-5">
            <div className="flex flex-col items-center gap-1 xs:gap-2 flex-1 min-w-0">
              {homeLogo ? (
                <img src={homeLogo} alt={event.homeTeam} className="h-14 w-14 xs:h-20 xs:w-20 sm:h-24 sm:w-24 object-contain drop-shadow-[0_0_8px_rgba(168,85,247,0.3)]" />
              ) : (
                <span className="text-xl xs:text-3xl sm:text-4xl font-black text-purple-500 dark:text-purple-400 uppercase tracking-tight">
                  {event.homeTeam.slice(0, 3)}
                </span>
              )}
              <h2 className="text-xs xs:text-base sm:text-lg font-black text-text-primary text-center leading-tight line-clamp-2">
                {event.homeTeam}
              </h2>
            </div>
            <div className="flex flex-col items-center gap-1 xs:gap-1.5 flex-shrink-0">
              <div className="h-10 w-10 xs:h-12 xs:w-12 sm:h-14 sm:w-14 rounded-xl xs:rounded-2xl bg-green-600 flex items-center justify-center shadow-lg shadow-green-600/40 rotate-3">
                <span className="text-base xs:text-lg sm:text-xl font-black text-white -rotate-3">
                  VS
                </span>
              </div>
              <div className="flex items-center gap-1 text-[9px] xs:text-[10px] text-text-muted">
                <span className="font-medium whitespace-nowrap">
                  {new Date(event.start_time).toLocaleString('es-MX', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>
            <div className="flex flex-col items-center gap-1 xs:gap-2 flex-1 min-w-0">
              {awayLogo ? (
                <img src={awayLogo} alt={event.awayTeam} className="h-14 w-14 xs:h-20 xs:w-20 sm:h-24 sm:w-24 object-contain drop-shadow-[0_0_8px_rgba(249,115,22,0.3)]" />
              ) : (
                <span className="text-xl xs:text-3xl sm:text-4xl font-black text-orange-500 dark:text-orange-400 uppercase tracking-tight">
                  {event.awayTeam.slice(0, 3)}
                </span>
              )}
              <h2 className="text-xs xs:text-base sm:text-lg font-black text-text-primary text-center leading-tight line-clamp-2">
                {event.awayTeam}
              </h2>
            </div>
          </div>

          {/* Market count bar */}
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 mb-4 xs:mb-5 text-[9px] xs:text-[10px] text-text-muted">
            <span className="flex items-center gap-1">
              {markets.length} mercados
            </span>
          </div>

          {/* Hero Market (Main Result) */}
          {heroMarket && heroSelections.length > 0 && (
            <div className="relative rounded-2xl overflow-hidden border-2 border-green-600/20 bg-gradient-to-b dark:from-white/[0.04] from-green-50/50 to-transparent p-4 xs:p-5 mb-4">
              <div className="relative">
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-xs font-bold text-green-400 uppercase tracking-wider">
                    Mercado Principal
                  </span>
                  <span className="text-[10px] text-text-muted">
                    &middot; {marketLabel(heroMarket)}
                  </span>
                </div>
                {renderSelections(heroMarket)}
              </div>
            </div>
          )}
        </div>

        <div className="h-[2px] bg-gradient-to-r from-green-600/0 via-green-600/60 to-green-600/0" />
      </div>

      {/* MARKETS SECTION */}
      <div className="max-w-3xl mx-auto px-3 xs:px-4 py-5 xs:py-6">
        {/* Search */}
        <div className="flex items-center gap-2 mb-5 bg-bg-secondary border border-border rounded-xl px-3.5 py-3 focus-within:border-green-600/40 focus-within:bg-bg-tertiary transition-all">
          <svg
            className="h-4 w-4 flex-shrink-0 text-text-muted"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth={2}
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
            />
          </svg>
          <input
            type="text"
            value={searchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Buscar mercado... (min. 2 caracteres)"
            className="flex-1 min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
          />
          {searchInput && (
            <button
              onClick={clearSearch}
              className="flex-shrink-0 text-text-muted hover:text-text-primary transition-colors"
            >
              <svg
                className="h-4 w-4 text-red-500"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18 18 6M6 6l12 12"
                />
              </svg>
            </button>
          )}
        </div>

        {initialSearch && (
          <div className="flex items-center gap-2 mb-4 text-xs text-text-muted">
            <span>
              {marketGroups.length} resultado
              {marketGroups.length !== 1 ? 's' : ''} para{' '}
              <span className="text-green-400 font-bold">
                &quot;{initialSearch}&quot;
              </span>
            </span>
            <button
              onClick={clearSearch}
              className="text-text-muted hover:text-text-primary underline"
            >
              limpiar
            </button>
          </div>
        )}

        {/* Market Groups */}
        <div className="space-y-2">
          {visibleGroups.map((group) => {
            const isExpanded = expandedGroups.has(group.mkt_sort)
            const hasMultiple = group.markets.length > 1

            return (
              <div
                key={group.mkt_sort}
                className="rounded-xl overflow-hidden border border-border bg-bg-secondary hover:border-border-hover transition-all duration-300"
              >
                <button
                  onClick={() => toggleGroup(group.mkt_sort)}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-bg-tertiary transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-8 w-8 rounded-lg flex items-center justify-center flex-shrink-0 bg-bg-tertiary text-text-muted">
                      <svg
                        className="h-4 w-4"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth={2}
                        stroke="currentColor"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z"
                        />
                      </svg>
                    </div>
                    <div className="flex flex-col items-start min-w-0">
                      <span className="text-sm font-bold text-text-primary truncate max-w-full">
                        {group.name}
                      </span>
                      <div className="flex items-center gap-2">
                        {group.mkt_sort_name &&
                          group.name !== group.mkt_sort_name && (
                            <span className="text-[10px] text-text-muted">
                              {group.mkt_sort_name}
                            </span>
                          )}
                        {hasMultiple && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-green-600/10 text-green-400 font-bold">
                            {group.markets.length}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div
                    className={`h-7 w-7 rounded-lg flex items-center justify-center transition-all duration-300 ${
                      isExpanded
                        ? 'bg-green-600/15 text-green-400 rotate-180'
                        : 'bg-bg-tertiary text-text-muted'
                    }`}
                  >
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="m19.5 8.25-7.5 7.5-7.5-7.5"
                      />
                    </svg>
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-3 pb-3 space-y-2">
                    {group.markets.length === 1 ? (
                      <div className="rounded-xl bg-bg-tertiary p-3 border border-border">
                        {group.markets[0].handicap && (
                          <div className="mb-2.5">
                            <span className="text-xs font-black text-text-primary bg-bg-elevated px-2.5 py-1 rounded-lg">
                              {group.markets[0].handicap}
                            </span>
                          </div>
                        )}
                        {renderSelections(group.markets[0], true)}
                      </div>
                    ) : (
                      group.markets
                        .sort(
                          (a, b) =>
                            parseFloat(a.handicap || '0') -
                            parseFloat(b.handicap || '0')
                        )
                        .map((market) => (
                          <div
                            key={market.mkt_id}
                            className="rounded-xl bg-bg-tertiary p-3 border border-border"
                          >
                            {market.handicap && (
                              <div className="flex items-center gap-2 mb-2.5">
                                <span className="text-xs font-black text-text-primary bg-bg-elevated px-2.5 py-1 rounded-lg">
                                  {market.handicap}
                                </span>
                                {market.name !== group.name && (
                                  <span className="text-[10px] text-text-muted truncate">
                                    {market.name}
                                  </span>
                                )}
                              </div>
                            )}
                            {!market.handicap && market.name !== group.name && (
                              <div className="mb-2.5">
                                <span className="text-xs font-semibold text-text-tertiary">
                                  {market.name}
                                </span>
                              </div>
                            )}
                            {renderSelections(market, true)}
                          </div>
                        ))
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Empty state */}
        {marketGroups.length === 0 && (
          <div className="text-center py-16">
            <p className="text-text-muted text-sm">
              No se encontraron mercados
            </p>
            {initialSearch && (
              <button
                onClick={clearSearch}
                className="mt-3 text-green-400 text-sm font-semibold hover:underline"
              >
                Limpiar b&uacute;squeda
              </button>
            )}
          </div>
        )}

        {/* Load More */}
        {hasMore && (
          <div className="mt-6 text-center">
            <button
              onClick={() =>
                setDisplayCount((prev) => prev + MARKETS_PER_PAGE)
              }
              className="group relative inline-flex items-center gap-2 px-8 py-3.5 rounded-xl bg-gradient-to-r from-green-600 to-green-700 text-white font-bold text-sm shadow-lg shadow-green-600/20 hover:shadow-green-600/40 transition-all duration-300 active:scale-95"
            >
              Ver m&aacute;s mercados ({listedGroups.length - displayCount}{' '}
              restantes)
              <svg
                className="h-4 w-4 group-hover:translate-y-0.5 transition-transform"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m19.5 8.25-7.5 7.5-7.5-7.5"
                />
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* COMMENTS SECTION */}
      <div className="max-w-3xl mx-auto px-3 xs:px-4 py-6 xs:py-8">
        <CommentSection
          eventId={event.ev_id}
          eventName={event.name}
          eventLeague={event.league}
          eventDate={event.start_time}
        />
      </div>

      {/* STICKY BET PANEL */}
      {selectedBet && (
        <div className="fixed bottom-14 xs:bottom-16 left-0 right-0 z-50 bg-bg-primary/95 backdrop-blur-md border-t border-border px-3 xs:px-4 py-2.5 xs:py-4 safe-area-bottom">
          <div className="max-w-3xl mx-auto space-y-3">
            <div
              className={`rounded-xl p-3 xs:p-4 space-y-3 border-2 ${colorClasses[betColor].betBg}`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-bold text-text-primary block">
                    {selectedBet.selectionName}
                  </span>
                  <span className="text-xs text-text-muted block">
                    {selectedBet.marketLabel}
                  </span>
                  <span className="text-xs text-text-tertiary">
                    Cuota:{' '}
                    <span className="text-text-secondary font-bold">
                      {selectedBet.odds.toFixed(2)}
                    </span>
                  </span>
                </div>
                <button
                  onClick={() => setSelectedBet(null)}
                  className="h-7 w-7 rounded-lg bg-bg-tertiary flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-bg-elevated transition-colors"
                >
                  <svg
                    className="h-3.5 w-3.5 text-red-500"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={2}
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M6 18 18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>

              <div
                className={`flex items-center gap-2 rounded-xl border-2 bg-bg-primary h-12 px-3 ${colorClasses[betColor].input}`}
              >
                <span className={`text-lg font-bold ${colorClasses[betColor].icon}`}>
                  $
                </span>
                <input
                  type="number"
                  value={betAmount}
                  onChange={(e) => handleBetAmountChange(e.target.value)}
                  className="flex-1 min-w-0 bg-transparent text-lg font-extrabold text-text-primary outline-none placeholder:text-text-muted [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  placeholder="100"
                />
              </div>

              {potentialWinnings > 0 && (
                <div
                  className={`rounded-xl p-3.5 ${colorClasses[betColor].winnings}`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-white/90">
                      Ganancia Potencial
                    </span>
                  </div>
                  <div className="text-3xl font-black text-white mb-0.5">
                    $
                    {potentialWinnings.toLocaleString('en-US', {
                      maximumFractionDigits: 2,
                    })}
                  </div>
                  <div className="flex items-center justify-between text-xs text-white/70">
                    <span>Beneficio neto:</span>
                    <span className="font-bold text-white">
                      +$
                      {(
                        potentialWinnings - parseFloat(betAmount || '0')
                      ).toLocaleString('en-US', {
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <a
              href={appendTrackingParams(`${CALIENTE_BASE_URL}&bet_ref=${selectedBet.betRef || ''}`)}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center justify-center gap-2 bg-green-600 text-white hover:bg-green-500 font-bold transition-all duration-200 active:scale-95 h-12 rounded-xl text-base"
            >
              APOSTAR ${betAmount || '0'}
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3"
                />
              </svg>
            </a>
          </div>
        </div>
      )}

      {selectedBet && <div className="h-48 xs:h-56" />}

      <Footer />
      <BottomNav />
    </div>
  )
}

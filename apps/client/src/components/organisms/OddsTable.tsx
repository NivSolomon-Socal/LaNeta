'use client'

import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { Event, Provider } from '@/types'
import { OddsCell } from '@/components/atoms/OddsCell'
import { ProviderBadge } from '@/components/molecules/ProviderBadge'

interface OddsTableProps {
  event: Event
  providers: Provider[]
  marketId?: string
  className?: string
}

export function OddsTable({
  event,
  providers,
  marketId = '1x2',
  className,
}: OddsTableProps) {
  const market = useMemo(
    () => event.markets.find((m) => m.marketId === marketId),
    [event.markets, marketId]
  )

  if (!market) {
    return (
      <div className="text-center py-8 text-text-tertiary">
        No hay cuotas disponibles para este mercado
      </div>
    )
  }

  // Sports without draw option (2-way markets)
  const hasDraw = !['tennis', 'basketball', 'box', 'americano'].includes(event.sport)

  const outcomes = Object.entries(market.outcomes).filter(
    ([outcomeId]) => outcomeId !== 'draw' || hasDraw
  )

  // Get outcome display name
  const getOutcomeLabel = (outcomeId: string, name: string) => {
    switch (outcomeId) {
      case 'home':
        return { label: event.homeTeam.name, sublabel: 'Local' }
      case 'draw':
        return { label: 'Empate', sublabel: 'X' }
      case 'away':
        return { label: event.awayTeam.name, sublabel: 'Visitante' }
      default:
        return { label: name, sublabel: '' }
    }
  }

  return (
    <div className={cn('overflow-x-auto custom-scrollbar -mx-4 px-4 xs:mx-0 xs:px-0', className)}>
      <table className="w-full min-w-[500px] xs:min-w-[600px]">
        <thead>
          <tr className="border-b border-border">
            <th className="text-left py-4 px-4 text-text-secondary font-medium w-48">
              Resultado
            </th>
            {providers.map((provider) => (
              <th key={provider.id} className="py-4 px-2 text-center">
                <ProviderBadge provider={provider} size="sm" showRating />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {outcomes.map(([outcomeId, outcome], index) => {
            const { label, sublabel } = getOutcomeLabel(outcomeId, outcome.name)

            return (
              <tr
                key={outcomeId}
                className={cn(
                  'border-b border-border/50 hover:bg-bg-secondary/50 transition-colors',
                  index === outcomes.length - 1 && 'border-b-0'
                )}
              >
                <td className="py-4 px-4">
                  <div className="flex flex-col">
                    <span className="font-medium text-text-primary">
                      {label}
                    </span>
                    {sublabel && (
                      <span className="text-xs text-text-tertiary">
                        {sublabel}
                      </span>
                    )}
                  </div>
                </td>
                {providers.map((provider) => {
                  const odds = outcome.odds[provider.id]
                  return (
                    <td key={provider.id} className="py-4 px-2 text-center">
                      {odds ? (
                        <OddsCell
                          odds={odds}
                          size="md"
                          onClick={() => {
                            // Handle click - could open provider link
                          }}
                        />
                      ) : (
                        <span className="text-text-muted">-</span>
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>

      {/* Legend */}
      <div className="flex items-center gap-3 xs:gap-6 mt-3 xs:mt-4 pt-3 xs:pt-4 border-t border-border/50 text-xs xs:text-sm flex-wrap">
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded bg-accent-success/20 border border-accent-success" />
          <span className="text-text-secondary">Mejor cuota</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-accent-success font-bold">↑</span>
          <span className="text-text-secondary">Cuota subió</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-accent-danger font-bold">↓</span>
          <span className="text-text-secondary">Cuota bajó</span>
        </div>
      </div>
    </div>
  )
}

// Compact horizontal odds row for event listings
interface OddsRowProps {
  event: Event
  providers: Provider[]
  className?: string
}

export function OddsRow({ event, providers, className }: OddsRowProps) {
  const market = event.markets.find((m) => m.marketId === '1x2')
  if (!market) return null

  // Sports without draw option (2-way markets)
  const hasDraw = !['tennis', 'basketball', 'box', 'americano'].includes(event.sport)

  return (
    <div className={cn('flex items-center gap-2 overflow-x-auto no-scrollbar', className)}>
      {providers.slice(0, 5).map((provider) => {
        const homeOdds = market.outcomes.home?.odds[provider.id]
        const drawOdds = market.outcomes.draw?.odds[provider.id]
        const awayOdds = market.outcomes.away?.odds[provider.id]

        if (!homeOdds) return null

        return (
          <div
            key={provider.id}
            className="flex flex-col items-center gap-1 p-2 bg-bg-tertiary rounded-lg min-w-[80px]"
          >
            <span
              className="text-xs font-medium"
              style={{ color: provider.color }}
            >
              {provider.shortName}
            </span>
            <div className="flex gap-1">
              <span className="text-xs font-mono">{homeOdds.value.toFixed(2)}</span>
              {hasDraw && drawOdds && (
                <span className="text-xs font-mono text-text-tertiary">
                  {drawOdds.value.toFixed(2)}
                </span>
              )}
              <span className="text-xs font-mono">{awayOdds?.value.toFixed(2)}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

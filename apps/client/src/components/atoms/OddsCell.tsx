'use client'

import { cn, formatOdds } from '@/lib/utils'
import { OddsValue, OddsFormat } from '@/types'
import { WatchButton } from '@/components/atoms/WatchButton'

interface WatchProps {
  eventId: string
  eventName: string
  sportCode: string
  selectionName: string
  startTime: string
}

interface OddsCellProps {
  odds: OddsValue
  format?: OddsFormat
  size?: 'sm' | 'md' | 'lg'
  showMovement?: boolean
  showBest?: boolean
  showProbability?: boolean
  onClick?: () => void
  className?: string
  watchProps?: WatchProps
}

export function OddsCell({
  odds,
  format = 'decimal',
  size = 'md',
  showMovement = true,
  showBest = true,
  showProbability = false,
  onClick,
  className,
  watchProps,
}: OddsCellProps) {
  const probability = odds.value > 0 ? (1 / odds.value) * 100 : 0
  const sizeClasses = {
    sm: 'text-sm px-2 py-1.5 min-w-[60px]',
    md: 'text-odds px-3 py-2 min-w-[80px]',
    lg: 'text-odds-lg px-4 py-3 min-w-[100px]',
  }

  const movementColors = {
    up: 'text-accent-success',
    down: 'text-accent-danger',
    stable: 'text-text-primary',
  }

  const cell = (
    <button
      onClick={onClick}
      className={cn(
        'relative rounded-lg font-mono font-bold text-center',
        'bg-bg-tertiary hover:bg-bg-elevated',
        'transition-all duration-150 ease-out',
        'hover:scale-105 hover:shadow-glow-accent',
        'focus:outline-none focus:ring-2 focus:ring-accent-primary focus:ring-offset-1 focus:ring-offset-bg-primary',
        sizeClasses[size],
        odds.isBest && showBest && 'bg-accent-success/10 border border-accent-success ring-1 ring-accent-success/50',
        odds.movement === 'up' && 'animate-odds-up',
        odds.movement === 'down' && 'animate-odds-down',
        className
      )}
    >
      <span className={cn('block', movementColors[odds.movement])}>
        {showProbability ? `${probability.toFixed(0)}%` : formatOdds(odds.value, format)}
      </span>

      {showMovement && odds.movement !== 'stable' && (
        <span
          className={cn(
            'absolute -top-1 -right-1 text-[10px] font-bold',
            movementColors[odds.movement]
          )}
        >
          {odds.movement === 'up' ? '↑' : '↓'}
        </span>
      )}

      {odds.isBest && showBest && (
        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 text-[9px] text-accent-success font-bold uppercase tracking-wider bg-bg-primary px-1 rounded">
          Mejor
        </span>
      )}
    </button>
  )

  if (!watchProps) return cell

  // WatchButton is a sibling of the cell's <button>, not a child:
  // a <button> inside a <button> is invalid HTML and breaks hydration.
  return (
    <div className="group/odds relative inline-block">
      {cell}
      <div className="absolute -top-1.5 -left-1.5 z-10 opacity-0 group-hover/odds:opacity-100 transition-opacity duration-150 [@media(hover:none)]:opacity-100 focus-within:opacity-100 has-[[aria-pressed=true]]:opacity-100">
        <WatchButton
          {...watchProps}
          currentOdds={odds.value}
        />
      </div>
    </div>
  )
}

'use client'

import { cn } from '@/lib/utils'
import { Event } from '@/types'
import { Badge } from '@/components/atoms/Badge'
import { ChevronRight } from 'lucide-react'

interface LiveBannerProps {
  events: Event[]
  onEventClick?: (event: Event) => void
  className?: string
}

export function LiveBanner({ events, onEventClick, className }: LiveBannerProps) {
  if (events.length === 0) return null

  return (
    <div
      className={cn(
        'bg-gradient-to-r from-accent-danger/20 via-bg-secondary to-accent-danger/20',
        'border border-accent-danger/30 rounded-xl p-3 xs:p-4',
        className
      )}
    >
      <div className="flex flex-col xs:flex-row items-start xs:items-center gap-2 xs:gap-4">
        <div className="flex items-center gap-2 shrink-0">
          <Badge variant="live">EN VIVO</Badge>
          <span className="text-text-primary font-medium text-sm xs:text-base">
            {events.length} {events.length === 1 ? 'evento' : 'eventos'}
          </span>
        </div>

        <div className="hidden xs:block h-6 w-px bg-border shrink-0" />

        <div className="flex items-center gap-2 xs:gap-3 overflow-x-auto no-scrollbar w-full xs:w-auto -mx-1 px-1">
          {events.map((event) => (
            <button
              key={event.id}
              onClick={() => onEventClick?.(event)}
              className="flex items-center gap-1.5 xs:gap-2 px-2.5 xs:px-3 py-1.5 bg-bg-tertiary hover:bg-bg-elevated rounded-lg transition-colors shrink-0 group tap-none active:scale-[0.97]"
            >
              <span className="text-xs xs:text-sm font-medium text-text-primary">
                {event.homeTeam.shortName}
              </span>
              <span className="text-text-tertiary text-[10px] xs:text-xs">vs</span>
              <span className="text-xs xs:text-sm font-medium text-text-primary">
                {event.awayTeam.shortName}
              </span>
              <ChevronRight className="w-3.5 h-3.5 xs:w-4 xs:h-4 text-text-tertiary group-hover:text-accent-primary transition-colors" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

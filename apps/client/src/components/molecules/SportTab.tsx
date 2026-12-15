'use client'

import { cn } from '@/lib/utils'
import { SportConfig } from '@/types'

interface SportTabProps {
  sport: SportConfig
  isActive?: boolean
  onClick?: () => void
  size?: 'sm' | 'md'
  className?: string
}

export function SportTab({
  sport,
  isActive = false,
  onClick,
  size = 'md',
  className,
}: SportTabProps) {
  const sizes = {
    sm: 'px-3 py-1.5 text-sm gap-1.5',
    md: 'px-4 py-2 text-base gap-2',
  }

  return (
    <button
      onClick={onClick}
      className={cn(
        'relative inline-flex items-center font-medium rounded-lg',
        'transition-all duration-200',
        'hover:bg-bg-tertiary',
        sizes[size],
        isActive
          ? 'text-accent-primary bg-accent-primary/10'
          : 'text-text-secondary hover:text-text-primary',
        className
      )}
    >
      <span className="text-lg">{sport.icon}</span>
      <span>{sport.shortName}</span>
      {isActive && (
        <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-accent-primary rounded-full" />
      )}
    </button>
  )
}

interface SportTabsProps {
  sports: SportConfig[]
  activeSport?: string
  onSportChange?: (sportId: string) => void
  className?: string
}

export function SportTabs({
  sports,
  activeSport,
  onSportChange,
  className,
}: SportTabsProps) {
  return (
    <div
      className={cn(
        'flex items-center gap-1 overflow-x-auto no-scrollbar pb-1',
        className
      )}
    >
      
    </div>
  )
}

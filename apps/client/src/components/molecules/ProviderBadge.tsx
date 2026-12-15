'use client'

import { cn } from '@/lib/utils'
import { Provider } from '@/types'

interface ProviderBadgeProps {
  provider: Provider
  size?: 'sm' | 'md' | 'lg'
  showRating?: boolean
  className?: string
}

export function ProviderBadge({
  provider,
  size = 'md',
  showRating = false,
  className,
}: ProviderBadgeProps) {
  const sizes = {
    sm: 'text-xs px-2 py-1',
    md: 'text-sm px-3 py-1.5',
    lg: 'text-base px-4 py-2',
  }

  return (
    <div
      className={cn(
        'inline-flex flex-col items-center justify-center rounded-lg',
        'bg-bg-tertiary border border-border',
        'transition-all duration-150 hover:border-border-hover',
        sizes[size],
        className
      )}
    >
      <span
        className="font-semibold"
        style={{ color: provider.color }}
      >
        {provider.shortName}
      </span>
      {showRating && (
        <span className="text-[10px] text-text-tertiary flex items-center gap-0.5">
          <span className="text-accent-warning">★</span>
          {provider.rating.toFixed(1)}
        </span>
      )}
    </div>
  )
}


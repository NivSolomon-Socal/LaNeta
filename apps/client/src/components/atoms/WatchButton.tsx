'use client'

import { useState } from 'react'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useWatchlist } from '@/contexts/WatchlistContext'
import { useAuth } from '@clerk/nextjs'

interface WatchButtonProps {
  eventId: string
  eventName: string
  sportCode: string
  selectionName: string
  currentOdds: number
  startTime: string
  size?: 'sm' | 'md'
  className?: string
}

export function WatchButton({
  eventId,
  eventName,
  sportCode,
  selectionName,
  currentOdds,
  startTime,
  size = 'sm',
  className,
}: WatchButtonProps) {
  const { isWatching, addWatch, removeWatch } = useWatchlist()
  const { isSignedIn } = useAuth()
  const watching = isWatching(eventId, selectionName)
  const [loading, setLoading] = useState(false)

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    if (!isSignedIn || loading) return

    setLoading(true)
    try {
      if (watching) {
        await removeWatch(eventId, selectionName)
      } else {
        await addWatch({ eventId, eventName, sportCode, selectionName, currentOdds, startTime })
      }
    } finally {
      setLoading(false)
    }
  }

  if (!isSignedIn) return null

  const sizes = {
    sm: { button: 'w-6 h-6', icon: 'w-3 h-3' },
    md: { button: 'w-7 h-7', icon: 'w-3.5 h-3.5' },
  }

  const { button: btnSize, icon: iconSize } = sizes[size]

  return (
    <button
      onClick={handleClick}
      disabled={loading}
      className={cn(
        'relative rounded-full flex items-center justify-center',
        'transition-all duration-200 ease-out',
        'active:scale-90',
        btnSize,
        watching
          ? 'text-accent-primary bg-accent-primary/20 shadow-[0_0_8px_rgba(255,107,53,0.3)]'
          : 'text-text-tertiary/60 hover:text-text-secondary hover:bg-bg-elevated/80 backdrop-blur-sm',
        loading && 'opacity-60 pointer-events-none',
        className
      )}
      title={watching ? 'Dejar de seguir' : 'Seguir cuota'}
      aria-label={watching ? 'Dejar de seguir' : 'Seguir cuota'}
    >
      {loading ? (
        <Loader2 className={cn(iconSize, 'animate-spin')} />
      ) : watching ? (
        <Eye className={cn(iconSize, 'drop-shadow-[0_0_3px_rgba(255,107,53,0.5)]')} />
      ) : (
        <EyeOff className={iconSize} />
      )}
    </button>
  )
}

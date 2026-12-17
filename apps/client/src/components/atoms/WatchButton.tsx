'use client'

import { useState } from 'react'
import { Eye, Loader2 } from 'lucide-react'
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
  const { isWatching, addWatch, removeWatch, loaded } = useWatchlist()
  const { isSignedIn } = useAuth()
  const watching = isWatching(eventId, selectionName)
  const [loading, setLoading] = useState(false)

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    // Until the list has loaded, a followed selection would look unfollowed, and a tap
    // would follow it again and reset its starting odds.
    if (!isSignedIn || loading || !loaded) return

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

  // Every page with odds requires sign-in (proxy.ts), so this only guards the moment before Clerk loads.
  if (!isSignedIn) return null

  const sizes = {
    sm: { button: 'w-6 h-6', icon: 'w-3 h-3' },
    md: { button: 'w-7 h-7', icon: 'w-3.5 h-3.5' },
  }

  const { button: btnSize, icon: iconSize } = sizes[size]

  return (
    <button
      onClick={handleClick}
      disabled={loading || !loaded}
      className={cn(
        'relative rounded-full flex items-center justify-center',
        'transition-all duration-200 ease-out',
        'active:scale-90',
        btnSize,
        watching
          ? 'text-accent-primary bg-accent-primary/20 shadow-[0_0_8px_rgba(255,107,53,0.3)]'
          : 'text-text-tertiary/60 hover:text-text-secondary hover:bg-bg-elevated/80',
        (loading || !loaded) && 'opacity-60 pointer-events-none',
        className
      )}
      title={watching ? 'Dejar de seguir esta cuota' : 'Seguir esta cuota y recibir alertas'}
      aria-label={watching ? `Dejar de seguir ${selectionName}` : `Seguir ${selectionName}`}
      aria-pressed={watching}
    >
      {loading ? (
        <Loader2 className={cn(iconSize, 'animate-spin')} />
      ) : (
        // Same eye both ways (a crossed-out eye read as "hidden"): following adds the
        // accent colour, glow and a thicker stroke.
        <Eye
          className={cn(iconSize, watching && 'drop-shadow-[0_0_3px_rgba(255,107,53,0.5)]')}
          strokeWidth={watching ? 2.75 : 2}
        />
      )}
    </button>
  )
}

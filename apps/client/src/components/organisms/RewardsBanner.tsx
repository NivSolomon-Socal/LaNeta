'use client'

import { useState, useEffect } from 'react'
import { Gift, ChevronRight, Star, X } from 'lucide-react'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { useRewardsAvailability } from '@/contexts/RewardsAvailabilityContext'
import { cn } from '@/lib/utils'

const DISMISS_KEY = 'laneta_rewards_banner_dismissed'

export function RewardsBanner() {
  const { user } = useUser()
  const { getToken } = useAuth()
  const { navigateTo } = useNavigationLoader()
  const { available, status } = useRewardsAvailability()
  const [dismissed, setDismissed] = useState(true)
  const [data, setData] = useState<{
    totalPoints: number
    nextStation: { name: string; pointsRemaining: number } | null
    claimable: number
  } | null>(null)

  useEffect(() => {
    // Check if dismissed in this session
    const d = sessionStorage.getItem(DISMISS_KEY)
    if (!d) setDismissed(false)
  }, [])

  useEffect(() => {
    if (!user || dismissed) return
    // Rewards API missing: the banner shows a new user's state (0 points) without calling it.
    if (status === 'unavailable') {
      setData({ totalPoints: 0, nextStation: null, claimable: 0 })
      return
    }
    if (!available) return
    let cancelled = false
    ;(async () => {
      try {
        const token = await getToken()
        if (!token || cancelled) return
        const res = await fetch('/api/rewards/progress', {
          headers: { Authorization: `Bearer ${token}` },
        })
        const json = await res.json()
        if (!cancelled && json.success) {
          const stations = json.data.stations || []
          setData({
            totalPoints: json.data.totalPoints,
            nextStation: json.data.nextStation,
            claimable: stations.filter((s: any) => s.status === 'available').length,
          })
        }
      } catch {}
    })()
    return () => { cancelled = true }
  }, [user, dismissed, getToken, available, status])

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation()
    sessionStorage.setItem(DISMISS_KEY, '1')
    setDismissed(true)
  }

  if (dismissed || !data || !user) return null

  return (
    <button
      onClick={() => navigateTo('/rewards')}
      className={cn(
        'w-full rounded-2xl border p-4 text-left transition-all',
        'bg-gradient-to-r from-accent-primary/10 via-bg-secondary to-[#CF3E81]/10',
        'border-accent-primary/20 hover:border-accent-primary/40',
        'relative overflow-hidden group'
      )}
    >
      {/* Dismiss X */}
      <div
        onClick={handleDismiss}
        className="absolute top-2 right-2 p-1 rounded-full hover:bg-bg-tertiary transition-colors z-10"
      >
        <X className="w-3.5 h-3.5 text-text-muted" />
      </div>

      <div className="flex items-center gap-4">
        {/* Icon */}
        <div className="w-12 h-12 rounded-xl bg-accent-primary/20 flex items-center justify-center shrink-0">
          <Gift className="w-6 h-6 text-accent-primary" />
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          {data.totalPoints === 0 ? (
            <>
              <p className="text-sm font-bold text-text-primary">Gana premios con Laneta</p>
              <p className="text-xs text-text-muted mt-0.5">
                Completa tareas, acumula puntos y desbloquea recompensas
              </p>
            </>
          ) : data.claimable > 0 ? (
            <>
              <p className="text-sm font-bold text-text-primary">
                Tienes {data.claimable} premio{data.claimable > 1 ? 's' : ''} por reclamar
              </p>
              <p className="text-xs text-text-muted mt-0.5">
                {data.totalPoints.toLocaleString()} puntos acumulados
              </p>
            </>
          ) : data.nextStation ? (
            <>
              <p className="text-sm font-bold text-text-primary">
                {data.totalPoints.toLocaleString()} puntos
              </p>
              <p className="text-xs text-text-muted mt-0.5">
                {data.nextStation.pointsRemaining.toLocaleString()} pts para{' '}
                <span className="text-accent-primary font-semibold">{data.nextStation.name}</span>
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-text-primary">
                {data.totalPoints.toLocaleString()} puntos acumulados
              </p>
              <p className="text-xs text-text-muted mt-0.5">
                Sigue ganando puntos con tareas diarias
              </p>
            </>
          )}
        </div>

        {/* Arrow */}
        <ChevronRight className="w-5 h-5 text-text-muted group-hover:text-accent-primary transition-colors shrink-0" />
      </div>
    </button>
  )
}

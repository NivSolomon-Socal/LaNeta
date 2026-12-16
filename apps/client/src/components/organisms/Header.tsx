'use client'

import { useState, useEffect, useCallback } from 'react'
import { Menu, User, Gift } from 'lucide-react'
import { useAuth } from '@clerk/nextjs'
import { ThemeToggle } from '@/components/atoms/ThemeToggle'
import { NotificationCenter } from '@/components/organisms/NotificationCenter'
import { MobileSidebar } from '@/components/organisms/MobileSidebar'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { useUser } from '@/contexts/UserContext'
import { useSocket } from '@/contexts/SocketContext'
import { useRewardsAvailability } from '@/contexts/RewardsAvailabilityContext'

interface HeaderProps {
  isSidebarOpen?: boolean
  onSidebarOpenChange?: (open: boolean) => void
}

export const Header = ({ isSidebarOpen: controlledOpen, onSidebarOpenChange }: HeaderProps) => {
  const [internalOpen, setInternalOpen] = useState(false)
  const { navigateTo } = useNavigationLoader()
  const { user } = useUser()

  const [totalPoints, setTotalPoints] = useState<number | null>(null)
  const { socket } = useSocket()
  const { getToken } = useAuth()
  const { available: rewardsAvailable, status: rewardsStatus } = useRewardsAvailability()

  const fetchPoints = useCallback(async () => {
    if (!user || !rewardsAvailable) return
    try {
      const token = await getToken()
      if (!token) return
      const res = await fetch('/api/rewards/progress', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (data.success) setTotalPoints(data.data.totalPoints)
    } catch {}
  }, [user, getToken, rewardsAvailable])

  useEffect(() => {
    fetchPoints()
    const onFocus = () => fetchPoints()
    const onVisible = () => { if (document.visibilityState === 'visible') fetchPoints() }
    const onRefresh = () => setTimeout(fetchPoints, 600)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('rewards:refresh', onRefresh)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('rewards:refresh', onRefresh)
    }
  }, [fetchPoints])

  useEffect(() => {
    if (!socket) return
    const handler = (data: { totalPoints?: number }) => {
      if (data.totalPoints != null) setTotalPoints(data.totalPoints)
    }
    socket.on('rewards:points_earned', handler)
    return () => { socket.off('rewards:points_earned', handler) }
  }, [socket])

  // Support both controlled and uncontrolled modes
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setIsOpen = onSidebarOpenChange || setInternalOpen

  const scrollToOffer = () => {
    const offerForm = document.getElementById('offer-form')
    if (offerForm) {
      offerForm.scrollIntoView({ behavior: 'smooth' })
    }
  }

  return (
    <>
      <header className="sticky top-0 z-50 bg-bg-primary/95 backdrop-blur-md border-b border-border">
        <div className="max-w-7xl mx-auto px-4">
          {/* Main Header Row */}
          <div className="flex items-center justify-between h-16">
            {/* Left: Hamburger + Logo */}
            <div className="flex items-center gap-3">
              {/* Hamburger Menu */}
              <button
                data-tour="header-menu"
                onClick={() => setIsOpen(true)}
                className="p-2 -ml-2 rounded-lg hover:bg-bg-tertiary transition-colors"
                aria-label="Abrir menu"
              >
                <Menu className="w-6 h-6 text-text-primary" />
              </button>

              {/* Logo */}
              <button onClick={() => navigateTo('/')} className="flex items-center gap-2">
                <span className="text-2xl font-display font-bold gradient-text">
                  LA NETA
                </span>
                <span className="hidden sm:inline text-xs text-text-tertiary">
                  Comparador de Cuotas
                </span>
              </button>
            </div>

            {/* Right: Actions */}
            <div className="flex items-center gap-2 sm:gap-3">
              {/* Theme Toggle */}
              <ThemeToggle size="sm" className="hidden sm:flex" />

              {/* Points Badge */}
              {/* Rewards API missing: 0 points, still a link to /rewards (which shows the default route). */}
              {(totalPoints !== null || (user && rewardsStatus === 'unavailable')) && (
                <button
                  onClick={() => navigateTo('/rewards')}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-primary/10 hover:bg-accent-primary/20 transition-colors"
                  title="Recompensas"
                >
                  <Gift className="w-4 h-4 text-accent-primary" />
                  <span className="text-xs font-bold text-accent-primary">
                    {(rewardsAvailable && totalPoints !== null ? totalPoints : 0).toLocaleString()}
                  </span>
                </button>
              )}

              {/* Notification Center */}
              <div data-tour="header-notifications">
                <NotificationCenter />
              </div>

              {/* User Avatar */}
              <button
                data-tour="header-profile"
                onClick={() => navigateTo('/profile')}
                className="p-1 rounded-full hover:ring-2 hover:ring-accent/50 transition-all"
              >
                {user?.imageUrl ? (
                  <img
                    src={user.imageUrl}
                    alt={user.firstName || 'Usuario'}
                    className="w-8 h-8 rounded-full object-cover"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-bg-tertiary flex items-center justify-center">
                    <User className="w-5 h-5 text-text-secondary" />
                  </div>
                )}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Sidebar */}
      <MobileSidebar isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </>
  )
}

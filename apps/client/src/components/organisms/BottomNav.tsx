'use client'

import { usePathname } from 'next/navigation'
import { Home, Radio, User, Gift } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'

interface NavItem {
  label: string
  href: string
  icon: React.ReactNode
  activeIcon?: React.ReactNode
  hasIndicator?: boolean
}

const navItems: NavItem[] = [
  {
    label: 'Inicio',
    href: '/',
    icon: <Home className="w-6 h-6" />,
  },

  {
    label: 'En Vivo',
    href: '/en-vivo',
    icon: <Radio className="w-6 h-6" />,
    hasIndicator: true,
  },
  {
    label: 'Premios',
    href: '/rewards',
    icon: <Gift className="w-6 h-6" />,
  },
  {
    label: 'Perfil',
    href: '/profile',
    icon: <User className="w-6 h-6" />,
  },
]

interface BottomNavProps {
  onMoreClick?: () => void
  liveCount?: number
  className?: string
}

export function BottomNav({ onMoreClick, liveCount = 0, className }: BottomNavProps) {
  const pathname = usePathname()
  const { navigateTo } = useNavigationLoader()

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/' || pathname === '/dashboard'
    if (href === '/profile') return pathname === '/profile'
    if (href === '/futbol') return ['/futbol', '/basketball', '/tennis', '/box', '/americano'].includes(pathname)
    if (href === '/en-vivo') return pathname === '/en-vivo'
    if (href === '/rewards') return pathname === '/rewards'
    return pathname.startsWith(href.split('?')[0])
  }

  return (
    <nav
      data-tour="bottom-nav"
      className={cn(
        'fixed bottom-0 left-0 right-0 z-40',
        'bg-bg-secondary/95 backdrop-blur-md',
        'border-t border-border',
        'md:hidden', // Only show on mobile
        'safe-area-bottom',
        className
      )}
    >
      <div className="flex items-center justify-around h-16 px-2">
        {navItems.map((item) => {
          const active = isActive(item.href)

          return (
            <button
              key={item.label}
              onClick={() => {
                if (!active) navigateTo(item.href)
              }}
              className={cn(
                'flex flex-col items-center justify-center',
                'w-full h-full',
                'transition-colors duration-150',
                'relative',
                active ? 'text-accent-primary' : 'text-text-tertiary'
              )}
            >
              {/* Icon Container */}
              <div className="relative">
                {item.icon}

                {/* Live Indicator Dot */}
                {item.hasIndicator && liveCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent-danger opacity-75" />
                    <span className="relative flex h-3 w-3 items-center justify-center rounded-full bg-accent-danger text-[8px] font-bold text-white">
                      {liveCount > 9 ? '9+' : liveCount}
                    </span>
                  </span>
                )}
              </div>

              {/* Label */}
              <span
                className={cn(
                  'text-[10px] mt-1 font-medium',
                  active ? 'text-accent-primary' : 'text-text-tertiary'
                )}
              >
                {item.label}
              </span>

              {/* Active Indicator Line */}
              {active && (
                <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-accent-primary rounded-full" />
              )}
            </button>
          )
        })}
      </div>

      {/* Safe area spacer for iOS */}
      <div className="h-safe-area-bottom bg-bg-secondary" />
    </nav>
  )
}

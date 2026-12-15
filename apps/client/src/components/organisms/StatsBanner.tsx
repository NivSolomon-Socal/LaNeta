'use client'

import { Users, Building2, Zap, Shield } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Stat {
  icon: React.ReactNode
  value: string
  label: string
  color: string
}

const stats: Stat[] = [
  {
    icon: <Users className="w-5 h-5 md:w-6 md:h-6" />,
    value: '50,000+',
    label: 'Usuarios Activos',
    color: 'text-accent-primary',
  },
  {
    icon: <Building2 className="w-5 h-5 md:w-6 md:h-6" />,
    value: '10+',
    label: 'Casas de Apuestas',
    color: 'text-accent-success',
  },
  {
    icon: <Zap className="w-5 h-5 md:w-6 md:h-6" />,
    value: 'Tiempo Real',
    label: 'Actualizacion',
    color: 'text-accent-warning',
  },
  {
    icon: <Shield className="w-5 h-5 md:w-6 md:h-6" />,
    value: '100%',
    label: 'Gratis',
    color: 'text-accent-premium',
  },
]

interface StatsBannerProps {
  className?: string
}

export function StatsBanner({ className }: StatsBannerProps) {
  return (
    <section className={cn('py-6 md:py-8', className)}>
      <div className="max-w-7xl mx-auto px-4">
        {/* Mobile: Horizontal scroll */}
        <div className="flex md:hidden gap-2 xs:gap-3 overflow-x-auto no-scrollbar -mx-4 px-4 pb-2">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="flex-shrink-0 flex items-center gap-2 xs:gap-3 bg-bg-secondary rounded-xl border border-border p-3 xs:p-4 min-w-[140px] xs:min-w-[170px]"
            >
              <div className={cn('p-1.5 xs:p-2 rounded-lg bg-bg-tertiary', stat.color)}>
                {stat.icon}
              </div>
              <div>
                <p className="text-base xs:text-lg font-bold text-text-primary">{stat.value}</p>
                <p className="text-[10px] xs:text-xs text-text-tertiary">{stat.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop: Grid layout */}
        <div className="hidden md:grid grid-cols-2 lg:grid-cols-4 gap-4">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="flex items-center gap-4 bg-bg-secondary rounded-xl border border-border p-5 hover:border-border-hover transition-colors"
            >
              <div className={cn('p-3 rounded-xl bg-bg-tertiary', stat.color)}>
                {stat.icon}
              </div>
              <div>
                <p className="text-xl font-bold text-text-primary">{stat.value}</p>
                <p className="text-sm text-text-tertiary">{stat.label}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

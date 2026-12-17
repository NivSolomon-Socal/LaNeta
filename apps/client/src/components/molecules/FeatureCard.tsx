'use client'

import Link from 'next/link'
import { ChevronRight, LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface FeatureCardProps {
  title: string
  description: string
  icon: LucideIcon
  href: string
  color?: 'primary' | 'success' | 'warning' | 'premium'
  badge?: string
  isNew?: boolean
  isComingSoon?: boolean
  className?: string
}

const colorClasses = {
  primary: {
    bg: 'bg-accent-primary/10',
    text: 'text-accent-primary',
    border: 'group-hover:border-accent-primary/50',
    glow: 'group-hover:shadow-glow-accent',
  },
  success: {
    bg: 'bg-accent-success/10',
    text: 'text-accent-success',
    border: 'group-hover:border-accent-success/50',
    glow: 'group-hover:shadow-glow-success',
  },
  warning: {
    bg: 'bg-accent-warning/10',
    text: 'text-accent-warning',
    border: 'group-hover:border-accent-warning/50',
    glow: '',
  },
  premium: {
    bg: 'bg-accent-premium/10',
    text: 'text-accent-premium',
    border: 'group-hover:border-accent-premium/50',
    glow: 'group-hover:shadow-glow-premium',
  },
}

export function FeatureCard({
  title,
  description,
  icon: Icon,
  href,
  color = 'primary',
  badge,
  isNew = false,
  isComingSoon = false,
  className,
}: FeatureCardProps) {
  const colors = colorClasses[color]

  const content = (
    <div
      className={cn(
        'relative h-full bg-bg-secondary rounded-2xl border border-border p-6',
        'transition-all duration-300',
        'group cursor-pointer',
        colors.border,
        colors.glow,
        isComingSoon && 'opacity-60 cursor-not-allowed',
        className
      )}
    >
      {/* Badges */}
      <div className="absolute top-4 right-4 flex items-center gap-2">
        {isNew && (
          <span className="px-2 py-0.5 rounded-full bg-accent-success/20 text-accent-success text-[10px] font-bold uppercase">
            Nuevo
          </span>
        )}
        {isComingSoon && (
          <span className="px-2 py-0.5 rounded-full bg-accent-warning/20 text-accent-warning text-[10px] font-bold uppercase">
            Pronto
          </span>
        )}
        {badge && !isNew && !isComingSoon && (
          <span className="px-2 py-0.5 rounded-full bg-bg-tertiary text-text-tertiary text-[10px] font-medium">
            {badge}
          </span>
        )}
      </div>

      {/* Icon */}
      <div className={cn('w-14 h-14 rounded-xl flex items-center justify-center mb-4', colors.bg)}>
        <Icon className={cn('w-7 h-7', colors.text)} />
      </div>

      {/* Content */}
      <h3 className="text-lg font-semibold text-text-primary mb-2 group-hover:text-accent-primary transition-colors">
        {title}
      </h3>
      <p className="text-text-secondary text-sm leading-relaxed mb-4">
        {description}
      </p>

      {/* CTA */}
      {!isComingSoon && (
        <div className="flex items-center gap-1 text-accent-primary text-sm font-medium">
          <span>Usar ahora</span>
          <ChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
        </div>
      )}
    </div>
  )

  if (isComingSoon) {
    return content
  }

  return (
    <Link href={href} className="block h-full">
      {content}
    </Link>
  )
}

// Compact variant for smaller spaces
export function FeatureCardCompact({
  title,
  description,
  icon: Icon,
  href,
  color = 'primary',
  className,
}: Omit<FeatureCardProps, 'badge' | 'isNew' | 'isComingSoon'>) {
  const colors = colorClasses[color]

  return (
    <Link
      href={href}
      className={cn(
        'flex items-center gap-4 p-4 rounded-xl',
        'bg-bg-secondary border border-border',
        'hover:border-border-hover transition-all duration-200',
        'group',
        className
      )}
    >
      <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center shrink-0', colors.bg)}>
        <Icon className={cn('w-5 h-5', colors.text)} />
      </div>
      <div className="flex-1 min-w-0">
        <h4 className="font-medium text-text-primary group-hover:text-accent-primary transition-colors truncate">
          {title}
        </h4>
        <p className="text-text-tertiary text-sm truncate">{description}</p>
      </div>
      <ChevronRight className="w-5 h-5 text-text-tertiary group-hover:text-accent-primary group-hover:translate-x-0.5 transition-all shrink-0" />
    </Link>
  )
}

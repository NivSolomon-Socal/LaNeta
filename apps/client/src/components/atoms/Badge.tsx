'use client'

import { cn } from '@/lib/utils'

interface BadgeProps {
  children: React.ReactNode
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'live' | 'premium'
  size?: 'sm' | 'md'
  className?: string
}

export function Badge({ children, variant = 'default', size = 'sm', className }: BadgeProps) {
  const variants = {
    default: 'bg-bg-tertiary text-text-secondary',
    success: 'bg-accent-success/20 text-accent-success border border-accent-success/30',
    warning: 'bg-accent-warning/20 text-accent-warning border border-accent-warning/30',
    danger: 'bg-accent-danger/20 text-accent-danger border border-accent-danger/30',
    live: 'bg-accent-danger text-white animate-pulse',
    premium: 'bg-accent-premium/20 text-accent-premium border border-accent-premium/30',
  }

  const sizes = {
    sm: 'px-2 py-0.5 text-xs',
    md: 'px-3 py-1 text-sm',
  }

  return (
    <span
      className={cn(
        'inline-flex items-center font-medium rounded-full',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {variant === 'live' && (
        <span className="w-2 h-2 bg-white rounded-full mr-1.5 animate-pulse" />
      )}
      {children}
    </span>
  )
}

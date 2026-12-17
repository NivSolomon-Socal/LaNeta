// Not a client module, so server components can style a link like a button.
import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className?: string): string {
  const baseStyles = 'inline-flex items-center justify-center font-semibold rounded-lg transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-bg-primary disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.97] tap-none'

  const variants = {
    primary: 'bg-accent-primary text-white hover:bg-accent-primary-hover focus:ring-accent-primary shadow-glow-accent hover:shadow-glow-accent',
    secondary: 'bg-bg-tertiary text-text-primary hover:bg-bg-elevated border border-border focus:ring-border-hover',
    ghost: 'bg-transparent text-text-secondary hover:text-text-primary hover:bg-bg-tertiary focus:ring-border',
    danger: 'bg-accent-danger text-white hover:bg-accent-danger-soft focus:ring-accent-danger',
  }

  const sizes = {
    sm: 'px-3 py-1.5 text-sm',
    md: 'px-4 py-2 text-base',
    lg: 'px-6 py-3 text-lg',
  }

  return cn(baseStyles, variants[variant], sizes[size], className)
}

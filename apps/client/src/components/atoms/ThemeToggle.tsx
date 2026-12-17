'use client'

import { Sun, Moon } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'

interface ThemeToggleProps {
  className?: string
  size?: 'sm' | 'md' | 'lg'
}

const sizeClasses = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
}

const iconSizes = {
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
}

export function ThemeToggle({ className, size = 'md' }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme()

  return (
    <button
      onClick={toggleTheme}
      className={cn(
        'relative rounded-xl flex items-center justify-center',
        'bg-bg-tertiary hover:bg-bg-elevated',
        'border border-border hover:border-border-hover',
        'transition-all duration-200',
        'focus:outline-none focus:ring-2 focus:ring-accent-primary focus:ring-offset-2 focus:ring-offset-bg-primary',
        sizeClasses[size],
        className
      )}
      aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
    >
      {/* Sun icon - visible in dark mode */}
      <Sun
        className={cn(
          iconSizes[size],
          'absolute transition-all duration-300',
          theme === 'dark'
            ? 'opacity-100 rotate-0 scale-100 text-accent-warning'
            : 'opacity-0 rotate-90 scale-0 text-accent-warning'
        )}
      />

      {/* Moon icon - visible in light mode */}
      <Moon
        className={cn(
          iconSizes[size],
          'absolute transition-all duration-300',
          theme === 'light'
            ? 'opacity-100 rotate-0 scale-100 text-accent-primary'
            : 'opacity-0 -rotate-90 scale-0 text-accent-primary'
        )}
      />
    </button>
  )
}

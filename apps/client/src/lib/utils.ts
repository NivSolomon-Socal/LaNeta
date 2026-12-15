import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatOdds(value: number, format: 'decimal' | 'american' | 'fractional' = 'decimal'): string {
  switch (format) {
    case 'decimal':
      return value.toFixed(2)
    case 'american':
      if (value >= 2) {
        return `+${Math.round((value - 1) * 100)}`
      }
      return `${Math.round(-100 / (value - 1))}`
    case 'fractional':
      const numerator = Math.round((value - 1) * 100)
      const denominator = 100
      const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a
      const divisor = gcd(numerator, denominator)
      return `${numerator / divisor}/${denominator / divisor}`
    default:
      return value.toFixed(2)
  }
}

export function formatDate(date: Date, locale = 'es-MX'): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function formatTime(date: Date, locale = 'es-MX'): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function getRelativeTime(date: Date): string {
  const now = new Date()
  const diff = date.getTime() - now.getTime()
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (diff < 0) {
    return 'En vivo'
  }
  if (minutes < 60) {
    return `En ${minutes} min`
  }
  if (hours < 24) {
    return `En ${hours}h`
  }
  return `En ${days}d`
}

export function getBestOdds(odds: Record<string, number>): { provider: string; value: number } | null {
  let best: { provider: string; value: number } | null = null

  for (const [provider, value] of Object.entries(odds)) {
    if (!best || value > best.value) {
      best = { provider, value }
    }
  }

  return best
}

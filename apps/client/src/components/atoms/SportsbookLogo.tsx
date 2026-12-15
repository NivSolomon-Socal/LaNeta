'use client'

import { cn } from '@/lib/utils'

interface SportsbookLogoProps {
  providerId: string
  providerName?: string
  shortName?: string
  color?: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  showName?: boolean
  className?: string
}

const sizeClasses = {
  xs: 'w-8 h-4 text-[8px] rounded',
  sm: 'w-14 h-14 text-[10px]',
  md: 'w-16 h-16 text-xs',
  lg: 'w-20 h-20 text-sm',
}

const logoStyles: Record<string, { bg: string; text: string; border?: string }> = {
  caliente: { bg: 'bg-[#FF0000]', text: 'text-white' },
  codere: { bg: 'bg-[#00A650]', text: 'text-white' },
  betway: { bg: 'bg-[#00A826]', text: 'text-white' },
  bet365: { bg: 'bg-[#006F3D]', text: 'text-white' },
  pinnacle: { bg: 'bg-[#0A4FA6]', text: 'text-white' },
  playdoit: { bg: 'bg-[#FF6600]', text: 'text-white' },
  betano: { bg: 'bg-[#FFC700]', text: 'text-black' },
  betmexico: { bg: 'bg-[#D4145A]', text: 'text-white' },
  betmaster: { bg: 'bg-[#FFC107]', text: 'text-black' },
  draftea: { bg: 'bg-[#7B2FF7]', text: 'text-white' },
  novibet: { bg: 'bg-[#E8360E]', text: 'text-white' },
  afun: { bg: 'bg-[#00D4AA]', text: 'text-black' },
  winpot: { bg: 'bg-[#1B3A7B]', text: 'text-white' },
  winnermx: { bg: 'bg-[#FFD700]', text: 'text-black' },
}

const logoImages: Record<string, string> = {}

const logoText: Record<string, string> = {
  caliente: 'CAL',
  codere: 'COD',
  betway: 'BW',
  bet365: '365',
  pinnacle: 'PIN',
  playdoit: 'PLY',
  betano: 'BTN',
  betmexico: 'BMX',
  betmaster: 'BM',
  draftea: 'DFT',
  novibet: 'NOV',
  afun: 'AFN',
  winpot: 'WIN',
  winnermx: 'WNR',
}

export function SportsbookLogo({
  providerId,
  providerName,
  shortName,
  color,
  size = 'md',
  showName = false,
  className,
}: SportsbookLogoProps) {
  const style = logoStyles[providerId] || { bg: 'bg-bg-tertiary', text: 'text-text-primary' }
  const displayText = shortName || logoText[providerId] || providerId.slice(0, 3).toUpperCase()
  const logoImage = logoImages[providerId]

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      {logoImage ? (
        <img
          src={logoImage}
          alt={providerName || providerId}
          className={cn('rounded-lg shrink-0 object-contain', sizeClasses[size])}
        />
      ) : (
        <div
          className={cn(
            'rounded-lg flex items-center justify-center font-bold shrink-0',
            sizeClasses[size],
            style.bg,
            style.text
          )}
          style={color ? { backgroundColor: color } : undefined}
          title={providerName || providerId}
        >
          {displayText}
        </div>
      )}
      {showName && (
        <span className="text-text-secondary text-sm font-medium truncate">
          {providerName || providerId}
        </span>
      )}
    </div>
  )
}

// Compact inline version for odds cells
export function SportsbookBadge({
  providerId,
  shortName,
  color,
  isBest = false,
  className,
}: {
  providerId: string
  shortName?: string
  color?: string
  isBest?: boolean
  className?: string
}) {
  const style = logoStyles[providerId] || { bg: 'bg-bg-tertiary', text: 'text-text-primary' }
  const displayText = shortName || logoText[providerId] || providerId.slice(0, 3).toUpperCase()

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold',
        isBest ? 'bg-accent-success/20 text-accent-success' : style.bg + ' ' + style.text,
        className
      )}
      style={!isBest && color ? { backgroundColor: color } : undefined}
    >
      {displayText}
      {isBest && <span className="text-[8px]">MEJOR</span>}
    </span>
  )
}

'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { Team } from '@/types'
import { getTeamLogo } from '@/utils/teamLogoResolver'

interface TeamDisplayProps {
  team: Team
  position?: 'left' | 'right'
  size?: 'sm' | 'md' | 'lg'
  showLogo?: boolean
  league?: string
  className?: string
}

export function TeamDisplay({
  team,
  position = 'left',
  size = 'md',
  showLogo = true,
  league,
  className,
}: TeamDisplayProps) {
  const [logoFailed, setLogoFailed] = useState(false)

  const sizes = {
    sm: {
      logo: 'w-7 h-7 xs:w-8 xs:h-8 text-xs xs:text-sm',
      img: 'w-6 h-6 xs:w-7 xs:h-7',
      name: 'text-xs xs:text-sm',
    },
    md: {
      logo: 'w-8 h-8 xs:w-10 xs:h-10 text-sm xs:text-base',
      img: 'w-7 h-7 xs:w-9 xs:h-9',
      name: 'text-sm xs:text-base',
    },
    lg: {
      logo: 'w-10 h-10 xs:w-14 xs:h-14 text-base xs:text-lg',
      img: 'w-9 h-9 xs:w-12 xs:h-12',
      name: 'text-sm xs:text-lg',
    },
  }

  const logoUrl = showLogo ? getTeamLogo(team.name, league) : null
  const showImage = logoUrl && !logoFailed

  const initials = team.shortName
    ? team.shortName.slice(0, 2).toUpperCase()
    : team.name.slice(0, 2).toUpperCase()

  const LogoOrFallback = () => {
    if (showImage) {
      return (
        <div
          className={cn(
            'flex items-center justify-center shrink-0',
            sizes[size].logo
          )}
        >
          <img
            src={logoUrl}
            alt={team.name}
            className={cn('object-contain', sizes[size].img)}
            onError={() => setLogoFailed(true)}
          />
        </div>
      )
    }

    return (
      <div
        className={cn(
          'rounded-full border border-border flex items-center justify-center font-bold text-text-secondary shrink-0',
          position === 'left'
            ? 'bg-purple-500/10 text-purple-400'
            : 'bg-orange-500/10 text-orange-400',
          sizes[size].logo
        )}
      >
        {initials}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'flex items-center gap-3',
        position === 'right' && 'flex-row-reverse',
        className
      )}
    >
      {showLogo && <LogoOrFallback />}
      <div className={cn('flex flex-col min-w-0', position === 'right' && 'items-end')}>
        <span className={cn('font-semibold text-text-primary truncate max-w-full', sizes[size].name)}>
          {team.name}
        </span>
        {team.country && (
          <span className="text-xs text-text-tertiary">{team.country}</span>
        )}
      </div>
    </div>
  )
}

interface TeamVsDisplayProps {
  homeTeam: Team
  awayTeam: Team
  size?: 'sm' | 'md' | 'lg'
  league?: string
  className?: string
}

export function TeamVsDisplay({
  homeTeam,
  awayTeam,
  size = 'md',
  league,
  className,
}: TeamVsDisplayProps) {
  return (
    <div className={cn('flex items-center justify-between gap-2 xs:gap-4', className)}>
      <TeamDisplay team={homeTeam} position="left" size={size} league={league} className="min-w-0 flex-1" />
      <span className="text-text-tertiary font-bold text-base xs:text-lg shrink-0">VS</span>
      <TeamDisplay team={awayTeam} position="right" size={size} league={league} className="min-w-0 flex-1" />
    </div>
  )
}

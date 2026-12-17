import { SportConfig } from '@/types'

export const sports: SportConfig[] = [
  {
    id: 'futbol',
    name: 'Fútbol',
    shortName: 'Fútbol',
    icon: '⚽',
    color: '#22C55E',
    priority: 1,
  },
  {
    id: 'basketball',
    name: 'Basketball',
    shortName: 'Basket',
    icon: '🏀',
    color: '#F97316',
    priority: 2,
  },
  {
    id: 'box',
    name: 'Boxeo',
    shortName: 'Box',
    icon: '🥊',
    color: '#DC2626',
    priority: 4,
  },
  {
    id: 'tennis',
    name: 'Tenis',
    shortName: 'Tenis',
    icon: '🎾',
    color: '#84CC16',
    priority: 5,
  },
  {
    id: 'americano',
    name: 'Fútbol Americano',
    shortName: 'NFL',
    icon: '🏈',
    color: '#8B5CF6',
    priority: 3,
  },
  {
    id: 'baseball',
    name: 'Béisbol',
    shortName: 'MLB',
    icon: '⚾',
    color: '#1E40AF',
    priority: 6,
  }
]

export const getSportConfig = (sportId: string): SportConfig | undefined => {
  return sports.find((s) => s.id === sportId)
}

const SPORT_ROUTES: Record<string, string> = {
  futbol: '/futbol',
  basketball: '/basketball',
  tennis: '/tennis',
  box: '/box',
  americano: '/americano',
  baseball: '/baseball',
}

export const getSportRoute = (sportId: string): string => {
  return SPORT_ROUTES[sportId] || `/dashboard?sport=${sportId}`
}

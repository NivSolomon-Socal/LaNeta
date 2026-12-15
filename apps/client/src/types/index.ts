// Re-export Caliente types
export * from './caliente'

// Sport types
export type SportType =
  | 'futbol'
  | 'basketball'
  | 'box'
  | 'tennis'
  | 'americano'
  | 'baseball'

// Odds types
export type OddsFormat = 'decimal' | 'american' | 'fractional'

export type OddsMovement = 'up' | 'down' | 'stable'

export interface OddsValue {
  value: number
  previousValue?: number
  movement: OddsMovement
  lastUpdated: Date
  isBest: boolean
  betRef?: string
}

export interface MarketOdds {
  marketId: string
  marketName: string
  outcomes: {
    [outcomeId: string]: {
      name: string
      odds: {
        [providerId: string]: OddsValue
      }
    }
  }
}

// Team types
export interface Team {
  id: string
  name: string
  shortName: string
  logo?: string
  country?: string
}

// League types
export interface League {
  id: string
  name: string
  shortName: string
  country: string
  logo?: string
  priority: number
}

// Event types
export type EventStatus = 'scheduled' | 'live' | 'finished' | 'postponed'

export interface Event {
  id: string
  sport: SportType
  league: League
  homeTeam: Team
  awayTeam: Team
  startTime: Date
  status: EventStatus
  venue?: string
  markets: MarketOdds[]
  isFeatured: boolean
}

// Provider types
export interface Provider {
  id: string
  name: string
  shortName: string
  logo?: string
  color: string
  rating: number
  deepLinkTemplate?: string
  isActive: boolean
  supportedSports: SportType[]
}

// Sport configuration
export interface SportConfig {
  id: SportType
  name: string
  shortName: string
  icon: string
  color: string
  priority: number
}

// Component props
export interface EventCardProps {
  event: Event
  providers: Provider[]
  variant?: 'compact' | 'featured'
  onCompareClick?: () => void
}

export interface OddsCellProps {
  odds: OddsValue
  format?: OddsFormat
  size?: 'sm' | 'md' | 'lg'
  isBest?: boolean
  showMovement?: boolean
  onClick?: () => void
  className?: string
}

export interface OddsTableProps {
  event: Event
  providers: Provider[]
  marketId?: string
  className?: string
}

import type { SportType } from '@/types'

/** Sports that use 2-way markets (no draw option) */
const TWO_WAY_SPORTS: SportType[] = ['tennis', 'basketball', 'box', 'americano', 'baseball']

/** Returns true if the sport supports a draw outcome */
export function hasDraw(sport: SportType): boolean {
  return !TWO_WAY_SPORTS.includes(sport)
}

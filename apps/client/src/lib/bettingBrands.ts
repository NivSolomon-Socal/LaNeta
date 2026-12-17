export type BettingBrand = {
  id: string
  name: string
  logo: string | null
  color: string
}

// Order drives display order.
// Keep IDs in lockstep with server/utils/brandConstants.js.
export const BETTING_BRANDS: readonly BettingBrand[] = [
  { id: 'caliente', name: 'Caliente', logo: '/brands/caliente.svg', color: '#FF4500' },
  { id: 'winner', name: 'Winner', logo: '/brands/winner.webp', color: '#FF6600' },
  { id: 'bet365', name: 'Bet365', logo: '/brands/bet365.svg', color: '#126E51' },
  { id: 'betway', name: 'Betway', logo: '/brands/betway.svg', color: '#00A826' },
  { id: 'codere', name: 'Codere', logo: '/brands/codere.svg', color: '#FFFFFF' },
  { id: 'betcris', name: 'Betcris', logo: '/brands/betcris.svg', color: '#D32F2F' },
  { id: 'playdoit', name: 'Playdoit', logo: '/brands/playdoit.png', color: '#E30613' },
  { id: 'betano', name: 'Betano', logo: '/brands/betano.svg', color: '#FFC700' },
  { id: 'other', name: 'Otra', logo: null, color: '#71717A' },
] as const

export const VALID_BRAND_IDS = new Set(BETTING_BRANDS.map(b => b.id))

export function brandById(id: string): BettingBrand | undefined {
  return BETTING_BRANDS.find(b => b.id === id)
}

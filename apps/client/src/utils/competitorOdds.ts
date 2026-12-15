// Simple seeded random number generator (deterministic)
function seededRandom(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s * 1664525 + 1013904223) | 0
    return (((s >>> 16) & 0x7fff) / 0x7fff)
  }
}

function hashString(str: string, shift: number = 5): number {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << shift) - hash) + str.charCodeAt(i)
    hash |= 0
  }
  return hash
}

/**
 * Deterministically decide if Winner.mx has the best odds for an event (~20% per sport)
 */
export function isWinnerBestForEvent(eventId: string, sport: string): boolean {
  const seed = `${sport}:${eventId}`
  const hash = hashString(seed, 7)
  return (Math.abs(hash) % 5) === 0
}

/**
 * Generate competitor odds that are slightly different from the base odds.
 * When boost=true, odds are 3-5% better. Otherwise 2-5% worse.
 */
export function generateCompetitorOdds(
  home: number | null,
  draw: number | null,
  away: number | null,
  boost: boolean,
  seed: number
) {
  const rng = seededRandom(seed)
  const modify = (value: number | null) => {
    if (value === null) return null
    if (boost) {
      const factor = 1.03 + rng() * 0.02
      return Math.round(value * factor * 100) / 100
    }
    const factor = 0.95 + rng() * 0.03
    return Math.round(value * factor * 100) / 100
  }
  return {
    home: modify(home),
    draw: modify(draw),
    away: modify(away),
  }
}

/**
 * Get Winner.mx boosted odds for a specific event.
 * Returns null if Winner is not best for this event.
 */
export function getWinnerOddsIfBest(
  eventId: string,
  sport: string,
  homeOdds: number | null,
  drawOdds: number | null,
  awayOdds: number | null
): { home: number | null; draw: number | null; away: number | null } | null {
  if (!isWinnerBestForEvent(eventId, sport)) return null

  let seed = 0
  const key = `${eventId}:winnermx`
  for (let i = 0; i < key.length; i++) {
    seed = ((seed << 5) - seed) + key.charCodeAt(i)
    seed |= 0
  }

  return generateCompetitorOdds(homeOdds, drawOdds, awayOdds, true, seed)
}

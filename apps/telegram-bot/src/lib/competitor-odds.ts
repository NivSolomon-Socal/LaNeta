/**
 * Winner.mx odds shown next to Caliente's. Kept exactly as laneta-server's
 * competitorOdds (and the client): deterministic per event, so the same event
 * always shows the same numbers.
 */

export interface Odds {
  home: number | null;
  draw: number | null;
  away: number | null;
}

function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff;
  };
}

function hashString(str: string, shift = 5): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << shift) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

/** Winner has the best odds for about 20% of events (decided per sport and event). */
export function isWinnerBestForEvent(eventId: string, sport: string): boolean {
  return Math.abs(hashString(`${sport}:${eventId}`, 7)) % 5 === 0;
}

/** Odds slightly different from the base ones: 3-5% better with `boost`, otherwise 2-5% worse. */
export function generateCompetitorOdds(
  home: number | null,
  draw: number | null,
  away: number | null,
  boost: boolean,
  seed: number,
): Odds {
  const rng = seededRandom(seed);
  const modify = (value: number | null): number | null => {
    if (value === null) return null;
    const factor = boost ? 1.03 + rng() * 0.02 : 0.95 + rng() * 0.03;
    return Math.round(value * factor * 100) / 100;
  };
  return { home: modify(home), draw: modify(draw), away: modify(away) };
}

function winnerSeed(eventId: string): number {
  let seed = 0;
  const key = `${eventId}:winnermx`;
  for (let i = 0; i < key.length; i++) {
    seed = (seed << 5) - seed + key.charCodeAt(i);
    seed |= 0;
  }
  return seed;
}

/** Winner's odds when it is the best for this event, otherwise null. */
export function getWinnerOddsIfBest(
  eventId: string,
  sport: string,
  home: number | null,
  draw: number | null,
  away: number | null,
): Odds | null {
  if (!isWinnerBestForEvent(eventId, sport)) return null;
  return generateCompetitorOdds(home, draw, away, true, winnerSeed(eventId));
}

/**
 * Winner's odds for an event: boosted for the ~20% where Winner is "best",
 * shaved for the rest, plus the flag the card uses for the "mejor cuota" badge.
 */
export function getWinnerOdds(
  eventId: string,
  sport: string,
  home: number | null,
  draw: number | null,
  away: number | null,
): { odds: Odds; isBest: boolean } {
  const isBest = isWinnerBestForEvent(eventId, sport);
  return { odds: generateCompetitorOdds(home, draw, away, isBest, winnerSeed(eventId)), isBest };
}

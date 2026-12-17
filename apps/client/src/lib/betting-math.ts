export interface BetResult {
  /** Stake times odds: what comes back if the bet wins. */
  payout: number
  /** Payout minus stake. */
  profit: number
}

export interface SimpleBetResult extends BetResult {
  /** 1 / odds, as a percentage. */
  impliedProbability: number
}

export interface ParlayResult extends BetResult {
  combinedOdds: number
}

/** Decimal odds below 1.01 cannot pay anything, so they are not a bet. */
export const MIN_ODDS = 1.01

function toNumber(value: string | number): number {
  const n = typeof value === 'number' ? value : parseFloat(value)
  return Number.isFinite(n) ? n : NaN
}

export function calcSimpleBet(stakeInput: string | number, oddsInput: string | number): SimpleBetResult | null {
  const stake = toNumber(stakeInput)
  const odds = toNumber(oddsInput)
  if (!(stake > 0) || !(odds >= MIN_ODDS)) return null
  const payout = stake * odds
  if (!Number.isFinite(payout)) return null
  return { payout, profit: payout - stake, impliedProbability: (1 / odds) * 100 }
}

/**
 * Combined bet. Blank legs are ignored, but a typed leg below MIN_ODDS makes the whole
 * result invalid, and at least 2 valid legs are needed for a combined bet.
 */
export function calcParlay(stakeInput: string | number, legInputs: string[]): ParlayResult | null {
  const stake = toNumber(stakeInput)
  if (!(stake > 0)) return null
  const legs = legInputs
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map(toNumber)
  if (legs.length < 2 || legs.some((o) => !(o >= MIN_ODDS))) return null
  const combinedOdds = legs.reduce((acc, o) => acc * o, 1)
  const payout = stake * combinedOdds
  if (!Number.isFinite(combinedOdds) || !Number.isFinite(payout)) return null
  return { combinedOdds, payout, profit: payout - stake }
}

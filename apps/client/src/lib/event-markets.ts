interface LineMarket {
  mkt_id: string
  name: string
  handicap?: string
}

/**
 * Market label with its handicap/total line (e.g. "Total de goles +2.5"). The line
 * is left out when there is none or the name already contains it.
 */
export function marketLabel(market: LineMarket): string {
  const line = market.handicap?.trim()
  if (!line || market.name.includes(line)) return market.name
  return `${market.name} ${line}`
}

/**
 * Groups for the list under the hero market. Only the hero market itself is dropped
 * (not its whole group); a group left with no markets is dropped. Nothing is dropped
 * when `heroMarketId` is null (e.g. while searching).
 */
export function listGroups<T extends { markets: Array<{ mkt_id: string }> }>(
  groups: T[],
  heroMarketId: string | null
): T[] {
  if (!heroMarketId) return groups
  return groups
    .map((g) => ({ ...g, markets: g.markets.filter((m) => m.mkt_id !== heroMarketId) }))
    .filter((g) => g.markets.length > 0)
}

/**
 * Market type (`mkt_sort`) that holds a sport's main odds. THE SAME TABLE as the server's
 * `MARKET_TYPE_BY_SPORT` (packages/core/src/odds-watchlist/check.ts, the market the odds
 * watchlist compares) and packages/sports `mainMarketType`; MRES when the sport isn't listed.
 * The client cannot import those packages (apps/client depends on no workspace package and
 * does not transpile them), so the table is copied and locked by a test.
 */
export const MAIN_MARKET_TYPE_BY_SPORT: Record<string, string> = {
  FOOT: 'MRES',
  BASK: 'H2HT',
  BASE: 'HHTT',
  TENN: 'HTOH',
  AMFO: 'H2HT',
  POLI: 'MRES',
  ESPS: 'MRES',
  BOXI: 'MREP',
}

export const mainMarketType = (sportCode: string | undefined): string =>
  MAIN_MARKET_TYPE_BY_SPORT[sportCode ?? ''] ?? 'MRES'

/**
 * The event's main market, by the server's rule (core `extractSelections`, sports
 * `match_result`): the first market whose `mkt_sort` is the sport's main type, else the
 * first market with selections. `fallback: false` returns only a real main-type market,
 * for a filtered list (a search) where "first" would not be the event's first.
 */
export function findMainMarket<T extends { mkt_sort: string; Seln?: unknown }>(
  markets: T[],
  sportCode: string | undefined,
  { fallback = true }: { fallback?: boolean } = {}
): T | undefined {
  const hasSelections = (m: T) => (Array.isArray(m.Seln) ? m.Seln.length > 0 : Boolean(m.Seln))
  const type = mainMarketType(sportCode)
  return (
    markets.find((m) => m.mkt_sort === type && hasSelections(m)) ??
    (fallback ? markets.find(hasSelections) : undefined)
  )
}

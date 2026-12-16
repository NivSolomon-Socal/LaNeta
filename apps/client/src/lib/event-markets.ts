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

interface LineMarket {
  mkt_id: string
  name: string
  handicap?: string
}

/**
 * Numbers written in a market name ("+4.5", "-1", "2.50"), as values. A number that is
 * part of a word ("1ª", "2nd") or of a longer number is not one of them.
 */
// No lookbehind: older iOS Safari (before 16.4) can't parse one, and that breaks the page.
const NUMBER_IN_NAME = /(^|[^\d.])([+-]?\d+(?:\.\d+)?)(?![\d.\p{L}ºª])/gu

/**
 * Market label with its handicap/total line (e.g. "Total de goles +2.5"). The line
 * is left out when there is none or the name already has it: the same value, with
 * or without a '+' ("Handicap 4.5" has "+4.5" and "4.50"; "Total 12.5" doesn't have
 * "2.5"; "Handicap -1.5" doesn't have "1.5").
 */
export function marketLabel(market: LineMarket): string {
  const line = market.handicap?.trim()
  if (!line) return market.name
  const value = Number(line)
  const inName =
    Number.isFinite(value) &&
    Array.from(market.name.matchAll(NUMBER_IN_NAME)).some((m) => Number(m[2]) === value)
  return inName ? market.name : `${market.name} ${line}`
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
 * The event's main market: the one the sports service marks `type: "match_result"` (kept as
 * `isMain`), with selections. That is the market the odds watchlist compares: both take the first
 * market of the sport's main type (`mainMarketType` in packages/sports, `MARKET_TYPE_BY_SPORT` in
 * core) in the feed's order, so the client keeps no copy of that table and doesn't depend on the
 * display order it sorts by. The tag is set before a search filters the list, so a search keeps
 * it. Undefined when there is none: then no market can be followed.
 */
export function findMainMarket<T extends { isMain?: boolean; Seln?: unknown }>(markets: T[]): T | undefined {
  const hasSelections = (m: T) => (Array.isArray(m.Seln) ? m.Seln.length > 0 : Boolean(m.Seln))
  return markets.find((m) => m.isMain === true && hasSelections(m))
}

/**
 * The market shown in the hero: the main market (the one that can be followed), or the
 * first market when there is none, so the hero and the follow buttons agree.
 */
export function heroMarketOf<T extends { isMain?: boolean; Seln?: unknown }>(markets: T[]): T | null {
  return findMainMarket(markets) ?? markets[0] ?? null
}

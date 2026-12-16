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

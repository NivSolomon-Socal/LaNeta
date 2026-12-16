import { describe, expect, it } from 'vitest'
import { MAIN_MARKET_TYPE_BY_SPORT, findMainMarket, listGroups, mainMarketType, marketLabel } from '@/lib/event-markets'

describe('marketLabel', () => {
  it('appends the line', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Total de goles', handicap: '+2.5' })).toBe('Total de goles +2.5')
  })
  it('keeps the name without a line or when it already has it', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Resultado' })).toBe('Resultado')
    expect(marketLabel({ mkt_id: '1', name: 'Total 2.5', handicap: '2.5' })).toBe('Total 2.5')
  })
})

describe('listGroups', () => {
  const groups = [
    { mkt_sort: 'a', markets: [{ mkt_id: '1' }, { mkt_id: '2' }, { mkt_id: '3' }] },
    { mkt_sort: 'b', markets: [{ mkt_id: '4' }] },
  ]
  it('drops only the hero market, keeping the rest of its group', () => {
    const out = listGroups(groups, '1')
    expect(out[0].markets.map((m) => m.mkt_id)).toEqual(['2', '3'])
    expect(out).toHaveLength(2)
  })
  it('drops a group left empty', () => {
    expect(listGroups(groups, '4').map((g) => g.mkt_sort)).toEqual(['a'])
  })
  it('keeps everything without a hero id', () => {
    expect(listGroups(groups, null)).toBe(groups)
  })
})

describe('main market rule (same as the server)', () => {
  const m = (mkt_id: string, mkt_sort: string, Seln: unknown = [{}]) => ({ mkt_id, mkt_sort, Seln })

  it('uses the same market types per sport as core odds-watchlist and packages/sports', () => {
    expect(MAIN_MARKET_TYPE_BY_SPORT).toEqual({
      FOOT: 'MRES', BASK: 'H2HT', BASE: 'HHTT', TENN: 'HTOH', AMFO: 'H2HT', POLI: 'MRES', ESPS: 'MRES', BOXI: 'MREP',
    })
    expect(mainMarketType('XXXX')).toBe('MRES')
    expect(mainMarketType(undefined)).toBe('MRES')
  })
  it('prefers the sport main type, even when it is not first', () => {
    expect(findMainMarket([m('1', 'TOTL'), m('2', 'MRES'), m('3', 'MRES')], 'FOOT')?.mkt_id).toBe('2')
    expect(findMainMarket([m('1', 'MRES'), m('2', 'H2HT')], 'BASK')?.mkt_id).toBe('2')
  })
  it('falls back to the first market with selections', () => {
    expect(findMainMarket([m('1', 'TOTL', []), m('2', 'BTTS')], 'FOOT')?.mkt_id).toBe('2')
    expect(findMainMarket([], 'FOOT')).toBeUndefined()
  })
  it('without fallback, returns only a real main-type market', () => {
    expect(findMainMarket([m('1', 'TOTL')], 'FOOT', { fallback: false })).toBeUndefined()
    expect(findMainMarket([m('1', 'TOTL'), m('2', 'MRES')], 'FOOT', { fallback: false })?.mkt_id).toBe('2')
  })
})

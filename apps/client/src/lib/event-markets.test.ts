import { describe, expect, it } from 'vitest'
import { findMainMarket, heroMarketOf, listGroups, marketLabel } from '@/lib/event-markets'

describe('marketLabel', () => {
  it('appends the line', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Total de goles', handicap: '+2.5' })).toBe('Total de goles +2.5')
  })
  it('keeps the name without a line or when it already has it', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Resultado' })).toBe('Resultado')
    expect(marketLabel({ mkt_id: '1', name: 'Total 2.5', handicap: '2.5' })).toBe('Total 2.5')
  })
  it('matches the line as a whole number, not inside another one', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Total 12.5', handicap: '2.5' })).toBe('Total 12.5 2.5')
    expect(marketLabel({ mkt_id: '1', name: 'Total 2.55', handicap: '2.5' })).toBe('Total 2.55 2.5')
  })
  it("treats a '+' line as the same number without the sign, but not a '-' one", () => {
    expect(marketLabel({ mkt_id: '1', name: 'Handicap 4.5', handicap: '+4.5' })).toBe('Handicap 4.5')
    expect(marketLabel({ mkt_id: '1', name: 'Handicap +4.5', handicap: '4.5' })).toBe('Handicap +4.5')
    expect(marketLabel({ mkt_id: '1', name: 'Handicap -1.5', handicap: '-1.5' })).toBe('Handicap -1.5')
    expect(marketLabel({ mkt_id: '1', name: 'Handicap -1.5', handicap: '1.5' })).toBe('Handicap -1.5 1.5')
    expect(marketLabel({ mkt_id: '1', name: 'Handicap 1.5', handicap: '-1.5' })).toBe('Handicap 1.5 -1.5')
  })
  it('compares values, so 2.50 is 2.5', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Total 2.5', handicap: '2.50' })).toBe('Total 2.5')
  })
  it('does not take an ordinal for the line', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Handicap asiático 1ª Mitad', handicap: '1' })).toBe('Handicap asiático 1ª Mitad 1')
    expect(marketLabel({ mkt_id: '1', name: 'Total 2nd Half', handicap: '2' })).toBe('Total 2nd Half 2')
  })
  it('keeps a line that is not a number', () => {
    expect(marketLabel({ mkt_id: '1', name: 'Total', handicap: 'Over' })).toBe('Total Over')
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

describe('findMainMarket', () => {
  const m = (mkt_id: string, isMain?: boolean, Seln: unknown = [{}]) => ({ mkt_id, isMain, Seln })

  it("returns the market the sports service marked as main, wherever it is in the list", () => {
    expect(findMainMarket([m('1'), m('2', true), m('3')])?.mkt_id).toBe('2')
  })
  it('does not fall back to another market (alerts only watch the main one)', () => {
    expect(findMainMarket([m('1'), m('2')])).toBeUndefined()
    expect(findMainMarket([])).toBeUndefined()
  })
  it('ignores a main market without selections', () => {
    expect(findMainMarket([m('1', true, []), m('2')])).toBeUndefined()
  })
})

describe('heroMarketOf', () => {
  const m = (mkt_id: string, isMain?: boolean, Seln: unknown = [{}]) => ({ mkt_id, isMain, Seln })

  it('is the main market even when another market comes first, so the hero can be followed', () => {
    expect(heroMarketOf([m('1'), m('2', true)])?.mkt_id).toBe('2')
  })
  it('falls back to the first market without a main one', () => {
    expect(heroMarketOf([m('1'), m('2')])?.mkt_id).toBe('1')
    expect(heroMarketOf([m('1', true, []), m('2')])?.mkt_id).toBe('1')
  })
  it('is null without markets', () => {
    expect(heroMarketOf([])).toBeNull()
  })
})

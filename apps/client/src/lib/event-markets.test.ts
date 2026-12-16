import { describe, expect, it } from 'vitest'
import { listGroups, marketLabel } from '@/lib/event-markets'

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

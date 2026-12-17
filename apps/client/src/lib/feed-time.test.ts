import { describe, expect, it } from 'vitest'
import { parseFeedTime } from '@/lib/feed-time'

describe('parseFeedTime', () => {
  it('treats times without a zone as UTC', () => {
    expect(parseFeedTime('2026-12-16T02:00:00').toISOString()).toBe('2026-12-16T02:00:00.000Z')
    expect(parseFeedTime('2026-12-16 02:00:00').toISOString()).toBe('2026-12-16T02:00:00.000Z')
    expect(parseFeedTime('2026-12-16T02:00:00.500').toISOString()).toBe('2026-12-16T02:00:00.500Z')
  })
  it('keeps explicit zones', () => {
    expect(parseFeedTime('2026-12-16T02:00:00Z').toISOString()).toBe('2026-12-16T02:00:00.000Z')
    expect(parseFeedTime('2026-12-15T20:00:00-06:00').toISOString()).toBe('2026-12-16T02:00:00.000Z')
    expect(parseFeedTime('2026-12-15T20:00:00-0600').toISOString()).toBe('2026-12-16T02:00:00.000Z')
  })
  it('treats a bare date as UTC midnight', () => {
    expect(parseFeedTime('2026-12-16').toISOString()).toBe('2026-12-16T00:00:00.000Z')
  })
  it('keeps named zones', () => {
    expect(parseFeedTime('2026-12-16 02:00:00 UTC').toISOString()).toBe('2026-12-16T02:00:00.000Z')
    expect(parseFeedTime('2026-12-16 02:00:00 GMT').toISOString()).toBe('2026-12-16T02:00:00.000Z')
  })
  it('never throws on a missing or non-string time', () => {
    expect(Number.isNaN(parseFeedTime(undefined).getTime())).toBe(true)
    expect(Number.isNaN(parseFeedTime(null).getTime())).toBe(true)
    expect(Number.isNaN(parseFeedTime(123).getTime())).toBe(true)
    expect(Number.isNaN(parseFeedTime('not a date').getTime())).toBe(true)
  })
})

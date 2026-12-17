import { describe, expect, it } from 'vitest'
import {
  formatPercent,
  groupByEvent,
  upcomingCount,
  oddsMovement,
  parseTargetOdds,
  passedTargetNotice,
  selectionLabel,
  sportIcon,
  startsSoon,
  targetStatus,
  timeUntil,
  updatedAgo,
  watchlistErrorMessage,
} from './watchlist'

const now = new Date('2026-12-17T12:00:00.000Z')
const later = (ms: number) => new Date(now.getTime() + ms)
const MIN = 60_000
const HOUR = 60 * MIN

describe('groupByEvent', () => {
  it('groups by event and keeps the first-seen order', () => {
    const items = [
      { eventId: 'b', n: 1 },
      { eventId: 'a', n: 2 },
      { eventId: 'b', n: 3 },
    ]
    expect(groupByEvent(items)).toEqual([
      ['b', [{ eventId: 'b', n: 1 }, { eventId: 'b', n: 3 }]],
      ['a', [{ eventId: 'a', n: 2 }]],
    ])
  })
})

describe('oddsMovement', () => {
  it('up and down, with rounded change and percent', () => {
    expect(oddsMovement(1.8, 2.1)).toEqual({ direction: 'up', change: 0.3, changePercent: 16.7 })
    expect(oddsMovement(2, 1.9)).toEqual({ direction: 'down', change: -0.1, changePercent: -5 })
  })
  it('flat when unchanged', () => {
    expect(oddsMovement(2.5, 2.5)).toEqual({ direction: 'flat', change: 0, changePercent: 0 })
  })
  it('null without a usable current price', () => {
    expect(oddsMovement(2, null)).toBeNull()
    expect(oddsMovement(2, undefined)).toBeNull()
    expect(oddsMovement(2, 0)).toBeNull()
  })
  it('formatPercent adds the plus sign', () => {
    expect(formatPercent(16.7)).toBe('+16.7%')
    expect(formatPercent(-5)).toBe('-5%')
    expect(formatPercent(0)).toBe('0%')
  })
})

describe('updatedAgo', () => {
  it.each([
    [later(-30_000), 'justo ahora'],
    [later(-5 * MIN), 'hace 5 min'],
    [later(-2 * HOUR), 'hace 2 h'],
    [later(-50 * HOUR), 'hace 2 d'],
  ])('%s → %s', (at, text) => {
    expect(updatedAgo(at, now)).toBe(text)
  })
})

describe('timeUntil and startsSoon', () => {
  it('counts down to kickoff', () => {
    expect(timeUntil(later(26 * HOUR + 5 * MIN), now)).toBe('1d 2h')
    expect(timeUntil(later(4 * HOUR + 10 * MIN), now)).toBe('4h 10m')
    expect(timeUntil(later(25 * MIN), now)).toBe('25m')
    expect(timeUntil(later(-MIN), now)).toBe('En curso')
  })
  it('soon means within 3 hours and not started', () => {
    expect(startsSoon(later(2 * HOUR), now)).toBe(true)
    expect(startsSoon(later(4 * HOUR), now)).toBe(false)
    expect(startsSoon(later(-MIN), now)).toBe(false)
  })
  it('reads ISO strings from the API', () => {
    expect(timeUntil(later(25 * MIN).toISOString(), now)).toBe('25m')
  })
})

describe('labels', () => {
  it('translates English selection names, keeps team names', () => {
    expect(selectionLabel('Draw')).toBe('Empate')
    expect(selectionLabel('DRAW')).toBe('Empate')
    expect(selectionLabel('América')).toBe('América')
  })
  it('sport icon falls back to football', () => {
    expect(sportIcon('BASK')).toBe('🏀')
    expect(sportIcon('XXXX')).toBe('⚽')
  })
})

describe('watchlistErrorMessage', () => {
  it('translates the API errors', () => {
    expect(watchlistErrorMessage('Watchlist limit reached (max 10)')).toMatch(/límite de 10 cuotas/)
    expect(watchlistErrorMessage('Event has already started')).toMatch(/ya comenzó/)
    expect(watchlistErrorMessage('targetOdds must be a number greater than 1 or null')).toMatch(/mayor a 1/)
  })
  it('falls back for unknown or missing errors', () => {
    expect(watchlistErrorMessage('Failed to update watchlist item')).toMatch(/Inténtalo de nuevo/)
    expect(watchlistErrorMessage(undefined, 'otro')).toBe('otro')
  })
})

describe('parseTargetOdds', () => {
  it('accepts decimals with a dot or a comma, rounded to 2 places', () => {
    expect(parseTargetOdds('2.5')).toEqual({ ok: true, value: 2.5 })
    expect(parseTargetOdds(' 2,456 ')).toEqual({ ok: true, value: 2.46 })
  })
  it('empty clears the target', () => {
    expect(parseTargetOdds('  ')).toEqual({ ok: true, value: null })
  })
  it('refuses text, negatives and values not above 1', () => {
    for (const input of ['abc', '-2', '1', '1.004', '0.5', '2.5.1']) {
      expect(parseTargetOdds(input).ok).toBe(false)
    }
  })
})

describe('targetStatus', () => {
  it('a higher target is reached when the price climbs to it', () => {
    expect(targetStatus(2, 2.4, 2.5)).toBe('pending')
    expect(targetStatus(2, 2.5, 2.5)).toBe('reached')
  })
  it('a lower target is reached when the price falls to it', () => {
    expect(targetStatus(2, 1.9, 1.8)).toBe('pending')
    expect(targetStatus(2, 1.75, 1.8)).toBe('reached')
  })
  it('without a current price, compares the initial one; null without a target', () => {
    expect(targetStatus(2, null, 2.5)).toBe('pending')
    expect(targetStatus(2, 2.6, null)).toBeNull()
  })
})

describe('passedTargetNotice', () => {
  it('nothing to say while the target is still ahead', () => {
    expect(passedTargetNotice(2, 2.1, 2.5)).toBeNull()
    expect(passedTargetNotice(2, 1.95, 1.8)).toBeNull()
  })
  it('price already above a higher target: alert only if it falls back', () => {
    expect(passedTargetNotice(2, 2.35, 2.2)).toBe('La cuota ya está en 2.35, por encima de tu objetivo: te avisaremos si baja hasta 2.20.')
  })
  it('price already below a lower target: alert only if it climbs back', () => {
    expect(passedTargetNotice(2, 1.75, 1.8)).toBe('La cuota ya está en 1.75, por debajo de tu objetivo: te avisaremos si sube hasta 1.80.')
  })
  it('price exactly on the target, and no current price (uses the starting one)', () => {
    expect(passedTargetNotice(2, 2.2, 2.2)).toMatch(/ya está en 2.20: te avisaremos cuando vuelva a cruzarla/)
    expect(passedTargetNotice(2, null, 2)).toMatch(/ya está en 2.00/)
  })
})

describe('upcomingCount', () => {
  const now = new Date('2026-12-17T12:00:00Z')
  it('counts only events that have not started, as the server does', () => {
    const items = [
      { startTime: '2026-12-17T11:55:00Z' }, // kicked off 5 minutes ago
      { startTime: '2026-12-17T12:00:00Z' }, // starts now: not upcoming (server uses startTime > now)
      { startTime: '2026-12-17T14:00:00Z' },
      { startTime: new Date('2026-12-18T00:00:00Z') },
    ]
    expect(upcomingCount(items, now)).toBe(2)
  })
})

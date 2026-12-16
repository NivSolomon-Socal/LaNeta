import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  hotGameToEvent,
  mainMarket,
  neutralSportToCode,
  neutralSportToSportType,
  teamsFromName,
  toEventPageData,
  type NeutralEventMarkets,
  type NeutralGame,
} from '@/lib/sports-format'

// Real API responses recorded in @laneta/sports (the format apps/api answers in).
const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../../../../packages/sports/src/odds-feed/__fixtures__/${name}`, import.meta.url), 'utf8')) as T

const football = fixture<{ data: { event: NeutralEventMarkets } }>('event-markets-football.json').data.event
const basketball = fixture<{ data: { event: NeutralEventMarkets } }>('event-markets-basketball.json').data.event
const topAi = fixture<{ hotGames: NeutralGame[]; events: NeutralGame[] }>('top-events-ai.json')

describe('sports', () => {
  it('maps the sports service names to the app sport and the old feed code', () => {
    expect(neutralSportToSportType('football')).toBe('futbol')
    expect(neutralSportToSportType('american_football')).toBe('americano')
    expect(neutralSportToSportType('boxing')).toBe('box')
    expect(neutralSportToCode('football')).toBe('FOOT')
    expect(neutralSportToCode('basketball')).toBe('BASK')
  })

  it('an unknown sport has no app sport', () => {
    expect(neutralSportToSportType('esports')).toBeNull()
    expect(neutralSportToCode('esports')).toBe('ESPORTS')
  })
})

describe('teamsFromName', () => {
  it('reads "Home v Away" and "Away @ Home"', () => {
    expect(teamsFromName('Cruz Azul v Guadalajara Chivas')).toEqual({ home: 'Cruz Azul', away: 'Guadalajara Chivas' })
    expect(teamsFromName('New York Knicks @ Charlotte Hornets')).toEqual({ home: 'Charlotte Hornets', away: 'New York Knicks' })
  })
})

describe('hotGameToEvent (dashboard top events)', () => {
  it('turns every real hot game of an app sport into an event', () => {
    const shown = topAi.hotGames.filter((g) => neutralSportToSportType(g.sport))
    const events = shown.map(hotGameToEvent)
    expect(events.length).toBeGreaterThan(0)
    expect(events.every((e) => e !== null)).toBe(true)
  })

  it('takes id, league, sport, teams and start time from the hot game', () => {
    const game = topAi.hotGames.find((g) => g.sport === 'football' && g.name.includes(' v '))!
    const event = hotGameToEvent(game)!
    const { home, away } = teamsFromName(game.name)
    expect(event).toMatchObject({ id: game.id, sport: 'futbol', isFeatured: true, status: 'scheduled' })
    expect(event.league.name).toBe(game.league)
    expect(event.homeTeam.name).toBe(home)
    expect(event.awayTeam.name).toBe(away)
    expect(event.startTime.toISOString()).toBe(new Date(game.start_time).toISOString())
  })

  it('home, draw and away odds come from the main market, with the bet_ref for the bet slip', () => {
    const game = topAi.hotGames.find((g) => g.sport === 'football' && mainMarket(g.markets)?.selections.length === 3)!
    const event = hotGameToEvent(game)!
    const sels = mainMarket(game.markets)!.selections
    const { outcomes } = event.markets[0]!
    expect(outcomes.home!.odds.caliente!.value).toBe(sels[0]!.odds)
    expect(outcomes.home!.odds.caliente!.betRef).toBe(sels[0]!.id)
    expect(outcomes.draw!.name).toBe(sels[1]!.name)
    expect(outcomes.away!.odds.caliente!.value).toBe(sels[2]!.odds)
  })

  it('an "@" game (away team listed first) still puts the home team at home', () => {
    const event = hotGameToEvent({
      id: '1', name: 'Away Team @ Home Team', start_time: '2026-12-20T01:00:00Z', sport: 'basketball', league: 'NBA',
      markets: [{ id: 'm', type: 'match_result', name: 'Money Line', selections: [
        { id: 'a', name: 'Away Team', odds: 2.5 }, { id: 'h', name: 'Home Team', odds: 1.6 },
      ] }],
    })!
    expect(event.homeTeam.name).toBe('Home Team')
    expect(event.markets[0]!.outcomes.home!.odds.caliente!.betRef).toBe('h')
    expect(event.markets[0]!.outcomes.away!.odds.caliente!.betRef).toBe('a')
  })

  it('a plain event without markets has no odds; no id or an unknown sport is skipped', () => {
    const plain = topAi.events.find((e) => neutralSportToSportType(e.sport))!
    expect(hotGameToEvent(plain)!.markets).toEqual([])
    expect(hotGameToEvent({ ...plain, id: '' })).toBeNull()
    expect(hotGameToEvent({ ...plain, sport: 'esports' })).toBeNull()
  })
})

describe('toEventPageData (event page)', () => {
  it('builds the event header from the real football response', () => {
    const { event } = toEventPageData(football)
    expect(event).toMatchObject({
      ev_id: football.id,
      homeTeam: 'Cruz Azul',
      awayTeam: 'Guadalajara Chivas',
      league: 'Liga MX',
      competition: 'Mexico',
      isLive: false,
      sportCode: 'FOOT',
      mkt_count: football.markets.length,
    })
  })

  it('uses the teams list for "@" names (basketball)', () => {
    const { event } = toEventPageData(basketball)
    expect(event.homeTeam).toBe('Charlotte Hornets')
    expect(event.awayTeam).toBe('New York Knicks')
    expect(event.sportCode).toBe('BASK')
  })

  it('markets keep their group, order and line, sorted by order', () => {
    const { markets } = toEventPageData(football)
    const orders = markets.map((m) => Number(m.disporder))
    expect(orders).toEqual([...orders].sort((a, b) => a - b))
    const total = markets.find((m) => m.mkt_sort === 'HCTG')!
    expect(total.handicap).toBe('+2.5')
    expect(total.Seln[0]!.hcap_value).toBe('+2.5')
    expect(markets.find((m) => m.mkt_sort === 'MRES')!.handicap).toBeUndefined()
  })

  it('selections carry the decimal odds, derived fractional and American odds, and the bet_ref', () => {
    const { markets } = toEventPageData(football)
    const sel = markets.find((m) => m.mkt_sort === 'MRES')!.Seln[0]!
    const source = football.markets.find((m) => m.group === 'MRES')!.selections[0]!
    expect(sel.name).toBe('Cruz Azul')
    expect(sel.Price).toEqual({ dec_prc: '2.22', frac_prc: '61/50', us_prc: '+122', bet_ref: source.id })
    expect(sel.seln_id).toBe(source.id)
  })

  it('drops markets without selections', () => {
    const { markets } = toEventPageData({ ...football, markets: [...football.markets, { id: 'x', type: 'other', name: 'Empty', group: 'XX', order: 1, line: null, selections: [] }] })
    expect(markets.some((m) => m.mkt_id === 'x')).toBe(false)
  })
})

describe('zone-less start times', () => {
  const game = (start_time: string) => ({ id: '1', name: 'A v B', start_time, sport: 'football', league: 'Liga MX' })
  const eventAt = (start_time: string) => ({
    id: '1', name: 'A v B', start_time, sport: 'football', league: 'Liga MX', region: null, is_live: false, teams: [], markets: [],
  })

  it('hotGameToEvent reads a time without a zone as UTC', () => {
    expect(hotGameToEvent(game('2026-12-16 02:00:00'))!.startTime.toISOString()).toBe('2026-12-16T02:00:00.000Z')
    expect(hotGameToEvent(game('2026-12-16T02:00:00Z'))!.startTime.toISOString()).toBe('2026-12-16T02:00:00.000Z')
  })

  it('toEventPageData gives the page a UTC ISO start_time', () => {
    expect(toEventPageData(eventAt('2026-12-16T02:00:00')).event.start_time).toBe('2026-12-16T02:00:00.000Z')
    expect(toEventPageData(eventAt('2026-12-15T20:00:00-06:00')).event.start_time).toBe('2026-12-16T02:00:00.000Z')
    expect(toEventPageData(eventAt('not a date')).event.start_time).toBe('not a date')
  })
})

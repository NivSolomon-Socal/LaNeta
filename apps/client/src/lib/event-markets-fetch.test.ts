import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { loadEventMarkets } from '@/lib/event-markets-fetch'

const respond = (status: number, body: unknown = {}) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('loadEventMarkets', () => {
  it('404 is not_found', async () => {
    expect((await loadEventMarkets('u', respond(404))).status).toBe('not_found')
  })
  it('400 (malformed event id) is not_found: retrying cannot help', async () => {
    expect((await loadEventMarkets('u', respond(400))).status).toBe('not_found')
  })
  it('5xx and 429 are temporary errors', async () => {
    expect((await loadEventMarkets('u', respond(500))).status).toBe('error')
    expect((await loadEventMarkets('u', respond(429))).status).toBe('error')
  })
  it('a network failure is a temporary error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const boom = (async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    expect((await loadEventMarkets('u', boom)).status).toBe('error')
  })
  it('200 without an event is not_found', async () => {
    expect((await loadEventMarkets('u', respond(200, { success: true, data: {} }))).status).toBe('not_found')
  })
  it('200 with an event is ok', async () => {
    const body = JSON.parse(
      readFileSync(new URL('../../../../packages/sports/src/odds-feed/__fixtures__/event-markets-football.json', import.meta.url), 'utf8')
    )
    const r = await loadEventMarkets('u', respond(200, body))
    expect(r.status).toBe('ok')
  })
})

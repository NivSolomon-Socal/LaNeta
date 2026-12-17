import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiProxyHeaders, playerIp } from './api-proxy'

const req = (headers: Record<string, string>) => new Request('http://localhost/api/user/me', { headers })

afterEach(() => vi.unstubAllEnvs())

describe('playerIp', () => {
  it('uses X-Real-IP (set by the edge)', () => {
    expect(playerIp(req({ 'x-real-ip': ' 198.51.100.9 ', 'x-forwarded-for': '6.6.6.6' }))).toBe('198.51.100.9')
  })

  it('ignores X-Forwarded-For in production (the browser can write it)', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(playerIp(req({ 'x-forwarded-for': '6.6.6.6' }))).toBeNull()
  })

  it('falls back to the last X-Forwarded-For entry outside production', () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(playerIp(req({ 'x-forwarded-for': '6.6.6.6, 127.0.0.1' }))).toBe('127.0.0.1')
    expect(playerIp(req({}))).toBeNull()
  })
})

describe('apiProxyHeaders', () => {
  it("passes on the player's IP with the proxy key", () => {
    vi.stubEnv('CLIENT_PROXY_SECRET', 'proxy-secret')
    expect(apiProxyHeaders(req({ 'x-real-ip': '198.51.100.9' }))).toEqual({
      'X-Client-IP': '198.51.100.9',
      'X-Client-Proxy-Key': 'proxy-secret',
    })
  })

  it('sends nothing without CLIENT_PROXY_SECRET', () => {
    vi.stubEnv('CLIENT_PROXY_SECRET', '')
    expect(apiProxyHeaders(req({ 'x-real-ip': '198.51.100.9' }))).toEqual({})
  })

  it("sends nothing when the player's IP is unknown", () => {
    vi.stubEnv('CLIENT_PROXY_SECRET', 'proxy-secret')
    vi.stubEnv('NODE_ENV', 'production')
    expect(apiProxyHeaders(req({}))).toEqual({})
  })
})

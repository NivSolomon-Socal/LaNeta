import { describe, expect, it } from 'vitest'
import {
  REF_SIGNUP_GRACE_MS,
  REF_TTL_MS,
  captureParams,
  isRefRejected,
  parseStoredRef,
  readStoredRef,
  refAppliesToAccount,
  serializeRef,
} from '@/lib/capture-params'

function fakeStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial }
  return {
    data,
    setItem: (k: string, v: string) => { data[k] = v },
    getItem: (k: string) => (k in data ? data[k]! : null),
    removeItem: (k: string) => { delete data[k] },
  }
}
const NOW = 1_800_000_000_000

describe('captureParams', () => {
  it('saves area as is and ref with a timestamp', () => {
    const s = fakeStorage()
    expect(captureParams(new URLSearchParams('ref=ABC123&area=mx'), s, NOW)).toEqual(['area', 'ref'])
    expect(s.data.area).toBe('mx')
    expect(JSON.parse(s.data.ref!)).toEqual({ code: 'ABC123', savedAt: NOW })
  })

  it('saves nothing when the params are absent or empty', () => {
    const s = fakeStorage()
    expect(captureParams(new URLSearchParams('ref=&x=1'), s, NOW)).toEqual([])
    expect(captureParams(new URLSearchParams('ref=%20'), s, NOW)).toEqual([])
    expect(s.data).toEqual({})
  })

  it('a newer link replaces the older code', () => {
    const s = fakeStorage()
    captureParams(new URLSearchParams('ref=OLD'), s, NOW)
    captureParams(new URLSearchParams('ref=NEW'), s, NOW + 1000)
    expect(readStoredRef(s, NOW + 1000)?.code).toBe('NEW')
  })

  it('opening the same code again keeps its first capture time', () => {
    const s = fakeStorage()
    captureParams(new URLSearchParams('ref=ABC'), s, NOW)
    captureParams(new URLSearchParams('ref=ABC'), s, NOW + 3 * 24 * 60 * 60 * 1000)
    expect(JSON.parse(s.data.ref!)).toEqual({ code: 'ABC', savedAt: NOW })
  })

  it('the same code captured after the stored one expired gets a new time', () => {
    const s = fakeStorage()
    captureParams(new URLSearchParams('ref=ABC'), s, NOW)
    captureParams(new URLSearchParams('ref=ABC'), s, NOW + REF_TTL_MS + 1)
    expect(JSON.parse(s.data.ref!)).toEqual({ code: 'ABC', savedAt: NOW + REF_TTL_MS + 1 })
  })
})

describe('parseStoredRef', () => {
  it('returns the code while it is within 30 days', () => {
    expect(parseStoredRef(serializeRef('ABC', NOW), NOW + REF_TTL_MS)).toEqual({ code: 'ABC', savedAt: NOW })
  })
  it('ignores it after 30 days', () => {
    expect(parseStoredRef(serializeRef('ABC', NOW), NOW + REF_TTL_MS + 1)).toBeNull()
  })
  it('rejects a value with no timestamp (its age, and so whether it predates sign-up, is unknown)', () => {
    expect(parseStoredRef('ABC123', NOW)).toBeNull()
  })
  it('returns null for nothing or unreadable values', () => {
    expect(parseStoredRef(null, NOW)).toBeNull()
    expect(parseStoredRef('', NOW)).toBeNull()
    expect(parseStoredRef('{bad', NOW)).toBeNull()
    expect(parseStoredRef('{"code":"A"}', NOW)).toBeNull()
    expect(parseStoredRef('{"code":1,"savedAt":1}', NOW)).toBeNull()
  })
})

describe('readStoredRef', () => {
  it('reads the saved code', () => {
    const s = fakeStorage({ ref: serializeRef('ABC', NOW) })
    expect(readStoredRef(s, NOW + 1)).toEqual({ code: 'ABC', savedAt: NOW })
    expect(s.data.ref).toBeDefined()
  })
  it('removes an expired code', () => {
    const s = fakeStorage({ ref: serializeRef('ABC', NOW) })
    expect(readStoredRef(s, NOW + REF_TTL_MS + 1)).toBeNull()
    expect(s.data.ref).toBeUndefined()
  })
  it('is null when nothing is saved', () => {
    expect(readStoredRef(fakeStorage(), NOW)).toBeNull()
  })
})

describe('refAppliesToAccount', () => {
  const iso = (ms: number) => new Date(ms).toISOString()
  it('applies to an account created after the code was captured', () => {
    expect(refAppliesToAccount(NOW, iso(NOW + 5 * 60_000))).toBe(true)
  })
  it('allows a browser clock ahead of the server by up to the grace period', () => {
    expect(refAppliesToAccount(NOW, iso(NOW - REF_SIGNUP_GRACE_MS))).toBe(true)
    expect(refAppliesToAccount(NOW, iso(NOW - REF_SIGNUP_GRACE_MS - 1))).toBe(false)
  })
  it('does not apply to an account that existed before the link was opened', () => {
    expect(refAppliesToAccount(NOW, iso(NOW - 30 * 24 * 3_600_000))).toBe(false)
  })
  it('accepts a timestamp in ms', () => {
    expect(refAppliesToAccount(NOW, NOW)).toBe(true)
  })
  it('decides nothing when the creation time is unknown', () => {
    expect(refAppliesToAccount(NOW, undefined)).toBeNull()
    expect(refAppliesToAccount(NOW, null)).toBeNull()
    expect(refAppliesToAccount(NOW, '')).toBeNull()
    expect(refAppliesToAccount(NOW, 'not a date')).toBeNull()
  })
})

describe('isRefRejected', () => {
  it('drops the code only when the code itself was refused (unknown or own code)', () => {
    for (const s of [400, 409, 422]) expect(isRefRejected(s)).toBe(true)
  })
  it('keeps it on a missing route, auth, rate limit, other 4xx, server errors and success', () => {
    for (const s of [200, 401, 403, 404, 405, 410, 429, 500, 502]) expect(isRefRejected(s)).toBe(false)
  })
})

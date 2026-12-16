import { describe, expect, it } from 'vitest'
import { REF_TTL_MS, captureParams, parseStoredRef, readStoredRef, serializeRef } from '@/lib/capture-params'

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
    expect(readStoredRef(s, NOW + 1000)).toBe('NEW')
  })
})

describe('parseStoredRef', () => {
  it('returns the code while it is within 30 days', () => {
    expect(parseStoredRef(serializeRef('ABC', NOW), NOW + REF_TTL_MS)).toBe('ABC')
  })
  it('ignores it after 30 days', () => {
    expect(parseStoredRef(serializeRef('ABC', NOW), NOW + REF_TTL_MS + 1)).toBeNull()
  })
  it('keeps a plain string saved by the previous version', () => {
    expect(parseStoredRef('ABC123', NOW)).toBe('ABC123')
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
    expect(readStoredRef(s, NOW + 1)).toBe('ABC')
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

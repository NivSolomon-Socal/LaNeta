import { describe, expect, it } from 'vitest'
import { isTransientFailure, MAX_ME_RETRIES, meRetryDelayMs } from './user-retry'

describe('isTransientFailure', () => {
  it('retries network errors, 429 and server errors', () => {
    for (const status of [undefined, 408, 429, 500, 502, 503, 504]) expect(isTransientFailure(status), String(status)).toBe(true)
  })

  it("doesn't retry answers that won't change", () => {
    for (const status of [200, 400, 401, 403, 404, 409]) expect(isTransientFailure(status), String(status)).toBe(false)
  })
})

describe('meRetryDelayMs', () => {
  it('backs off 1 s, 2 s, 4 s, then stops', () => {
    expect(meRetryDelayMs(0, 503, null, 0)).toBe(1000)
    expect(meRetryDelayMs(1, 503, null, 0)).toBe(2000)
    expect(meRetryDelayMs(2, undefined, null, 0)).toBe(4000)
    expect(meRetryDelayMs(MAX_ME_RETRIES, 503, null, 0)).toBeNull()
  })

  it("waits as long as the API's Retry-After says", () => {
    expect(meRetryDelayMs(0, 429, '3', 0)).toBe(3000)
  })

  it('shows the retry screen instead of waiting more than 10 s', () => {
    expect(meRetryDelayMs(0, 429, '45', 0)).toBeNull()
  })

  it('ignores an unreadable Retry-After', () => {
    expect(meRetryDelayMs(0, 429, 'soon', 0)).toBe(1000)
  })

  it('adds up to half a second of jitter', () => {
    expect(meRetryDelayMs(0, 503, null, 1)).toBe(1500)
  })

  it("doesn't retry a failure that won't change", () => {
    expect(meRetryDelayMs(0, 401, null, 0)).toBeNull()
  })
})

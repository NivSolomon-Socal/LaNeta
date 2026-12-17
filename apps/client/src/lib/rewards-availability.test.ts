import { describe, expect, it } from 'vitest'
import { isTemporaryFailure, rewardsStatusFromResponse } from '@/lib/rewards-availability'

describe('rewardsStatusFromResponse', () => {
  it('2xx means the rewards API is there', () => {
    expect(rewardsStatusFromResponse(200)).toBe('available')
    expect(rewardsStatusFromResponse(204)).toBe('available')
  })

  it('a missing route (404) means unavailable', () => {
    expect(rewardsStatusFromResponse(404)).toBe('unavailable')
  })

  it('a rate limit, server error or network error is an error that is retried', () => {
    for (const s of [429, 500, 502, 503, undefined]) {
      expect(rewardsStatusFromResponse(s)).toBe('error')
      expect(isTemporaryFailure(s)).toBe(true)
    }
  })

  it('signed out or token not ready decides nothing', () => {
    expect(rewardsStatusFromResponse(401)).toBeNull()
    expect(rewardsStatusFromResponse(403)).toBeNull()
    expect(isTemporaryFailure(401)).toBe(false)
    expect(isTemporaryFailure(403)).toBe(false)
    expect(isTemporaryFailure(404)).toBe(false)
  })

  it('other 4xx answers mean unavailable and are not retried', () => {
    for (const s of [400, 405, 410, 422]) {
      expect(rewardsStatusFromResponse(s)).toBe('unavailable')
      expect(isTemporaryFailure(s)).toBe(false)
    }
  })
})

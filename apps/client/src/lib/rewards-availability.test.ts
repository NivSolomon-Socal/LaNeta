import { describe, expect, it } from 'vitest'
import { rewardsStatusFromResponse } from '@/lib/rewards-availability'

describe('rewardsStatusFromResponse', () => {
  it('2xx means the rewards API is there', () => {
    expect(rewardsStatusFromResponse(200)).toBe('available')
    expect(rewardsStatusFromResponse(204)).toBe('available')
  })

  it('a missing route, a server error or a network error means unavailable', () => {
    expect(rewardsStatusFromResponse(404)).toBe('unavailable')
    expect(rewardsStatusFromResponse(500)).toBe('unavailable')
    expect(rewardsStatusFromResponse(502)).toBe('unavailable')
    expect(rewardsStatusFromResponse(undefined)).toBe('unavailable')
  })

  it('signed out or token not ready decides nothing', () => {
    expect(rewardsStatusFromResponse(401)).toBeNull()
    expect(rewardsStatusFromResponse(403)).toBeNull()
  })
})

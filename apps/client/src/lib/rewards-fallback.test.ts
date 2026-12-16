import { describe, expect, it } from 'vitest'
import { FALLBACK_PROGRESS, FALLBACK_STATIONS, FALLBACK_TASKS } from '@/lib/rewards-fallback'

describe('rewards fallback (laneta-server seed)', () => {
  it('has the 5 stations, all locked, cheapest first', () => {
    expect(FALLBACK_STATIONS.map((s) => s.pointsRequired)).toEqual([100, 300, 1000, 5000, 10000])
    expect(FALLBACK_STATIONS.every((s) => s.status === 'locked' && !s.unlocked)).toBe(true)
    expect(FALLBACK_STATIONS[0]!.prizeName).toBe('100 MXN prepaid card')
  })

  it('a user with 0 points is heading to station 1, 100 points away', () => {
    expect(FALLBACK_PROGRESS.totalPoints).toBe(0)
    expect(FALLBACK_PROGRESS.nextStation).toMatchObject({ name: 'Estacion 1 · 100 MXN', pointsRemaining: 100 })
  })

  it('has the 8 missions the deployed client shows, in seed order; referral and Telegram are not active yet', () => {
    expect(FALLBACK_TASKS.map((t) => t.type)).toEqual([
      'referral', 'email_reply', 'feedback', 'social_follow', 'comment', 'telegram_join', 'caliente_signup', 'caliente_fd',
    ])
    expect(FALLBACK_TASKS.filter((t) => !t.isActive).map((t) => t.type)).toEqual(['referral', 'telegram_join'])
    expect(FALLBACK_TASKS.every((t) => t.completedCount === 0 && !t.isMaxed)).toBe(true)
  })
})

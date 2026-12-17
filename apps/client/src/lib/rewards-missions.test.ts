import { describe, expect, it } from 'vitest'
import { FALLBACK_TASKS } from '@/lib/rewards-fallback'
import { visibleMissions } from '@/lib/rewards-missions'

describe('visibleMissions', () => {
  it('leaves out the Caliente missions, which have no label or link', () => {
    expect(visibleMissions(FALLBACK_TASKS).map((t) => t.type)).toEqual([
      'referral', 'email_reply', 'feedback', 'social_follow', 'comment', 'telegram_join',
    ])
  })
})

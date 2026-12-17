import { describe, expect, it } from 'vitest'
import { isSportsAlertsDisabled, sportsAlertsActive } from '@/lib/alert-preferences'

describe('alert preferences', () => {
  it('disables the sports switch while email alerts are off', () => {
    expect(isSportsAlertsDisabled(false)).toBe(true)
    expect(isSportsAlertsDisabled(true)).toBe(false)
  })
  it('hot-game emails go out only when alerts and sportsAlerts are both on (as on the server)', () => {
    expect(sportsAlertsActive({ alerts: true, sportsAlerts: true })).toBe(true)
    expect(sportsAlertsActive({ alerts: false, sportsAlerts: true })).toBe(false)
    expect(sportsAlertsActive({ alerts: true, sportsAlerts: false })).toBe(false)
    expect(sportsAlertsActive({})).toBe(false)
  })
})

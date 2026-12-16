import { describe, expect, it } from 'vitest'
import { isOddsAlertsDisabled, oddsAlertsActive } from '@/lib/alert-preferences'

describe('alert preferences', () => {
  it('disables the odds switch while the master switch is off', () => {
    expect(isOddsAlertsDisabled(false)).toBe(true)
    expect(isOddsAlertsDisabled(true)).toBe(false)
  })
  it('odds alerts are active only when both switches are on (as on the server)', () => {
    expect(oddsAlertsActive({ alerts: true, oddsAlerts: true })).toBe(true)
    expect(oddsAlertsActive({ alerts: false, oddsAlerts: true })).toBe(false)
    expect(oddsAlertsActive({ alerts: true, oddsAlerts: false })).toBe(false)
    expect(oddsAlertsActive({})).toBe(true)
  })
})

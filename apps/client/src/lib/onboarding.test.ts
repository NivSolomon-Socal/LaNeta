import { describe, expect, it } from 'vitest'
import {
  closestTimeOption,
  isNeverRedirectPath,
  isOnboardingIncompleteBody,
  missingSteps,
  onboardingMode,
  onboardingRedirect,
  onboardingUrl,
  parseStep,
  prefillFromUser,
  resolveStep,
  safeNext,
  splitPhone,
} from './onboarding'

const complete = { onboardingCompleted: true, phoneNumber: '+525512345678', missingFields: [] }

describe('missingSteps', () => {
  it("uses the API's missingFields, in onboarding order, ignoring unknown names", () => {
    expect(missingSteps({ onboardingCompleted: true, missingFields: ['alerts', 'phone', 'nope'] })).toEqual(['phone', 'alerts'])
  })

  it("falls back to the client's view when the API doesn't send missingFields", () => {
    expect(missingSteps({ onboardingCompleted: false })).toEqual(['time', 'phone', 'alerts'])
    expect(missingSteps({ onboardingCompleted: true, phoneNumber: null })).toEqual(['phone'])
    expect(missingSteps({ onboardingCompleted: true, phoneNumber: '+525512345678' })).toEqual([])
  })
})

describe('onboardingMode', () => {
  it('new / full / single / done', () => {
    expect(onboardingMode({ onboardingCompleted: false, missingFields: ['time', 'phone', 'alerts'] })).toBe('new')
    expect(onboardingMode({ onboardingCompleted: true, missingFields: ['time', 'phone', 'alerts'] })).toBe('full')
    expect(onboardingMode({ onboardingCompleted: true, missingFields: ['time', 'alerts'] })).toBe('full')
    expect(onboardingMode({ onboardingCompleted: true, missingFields: ['phone'] })).toBe('single')
    expect(onboardingMode(complete)).toBe('done')
  })
})

describe('onboardingRedirect', () => {
  it('sends a new signup to the start of onboarding', () => {
    expect(onboardingRedirect({ onboardingCompleted: false }, '/dashboard')).toBe('/onboarding?step=budget')
  })

  it('sends an onboarded user missing 2+ fields to the start (prefilled there), without next', () => {
    const user = { onboardingCompleted: true, missingFields: ['time', 'phone', 'alerts'] }
    expect(onboardingRedirect(user, '/watchlist')).toBe('/onboarding?step=budget')
  })

  it('sends an onboarded user missing one field to that step, coming back to the page afterwards', () => {
    const user = { onboardingCompleted: true, phoneNumber: null, missingFields: ['phone'] }
    expect(onboardingRedirect(user, '/watchlist', '/watchlist?tab=live')).toBe(
      '/onboarding?step=phone&next=%2Fwatchlist%3Ftab%3Dlive',
    )
  })

  it('lets a complete user stay', () => {
    expect(onboardingRedirect(complete, '/dashboard')).toBeNull()
  })

  it('never redirects on sign-in, sign-up, onboarding and the legal pages', () => {
    const user = { onboardingCompleted: false }
    for (const path of ['/sign-in', '/sign-in/factor-one', '/sign-up', '/onboarding', '/privacy-policy', '/terms-of-use', '/unsubscribe']) {
      expect(onboardingRedirect(user, path)).toBeNull()
    }
    expect(isNeverRedirectPath('/onboardingx')).toBe(false)
    expect(isNeverRedirectPath('/')).toBe(false)
  })
})

describe('parseStep / resolveStep', () => {
  const allValid = { budget: true, phone: true }

  it('parses only known step names', () => {
    expect(parseStep('phone')).toBe('phone')
    expect(parseStep('PHONE')).toBeNull()
    expect(parseStep(null)).toBeNull()
  })

  it('an unknown or missing ?step= opens the first step', () => {
    expect(resolveStep(null, 'new', [], allValid)).toBe('budget')
    expect(resolveStep('telefono', 'new', [], allValid)).toBe('budget')
  })

  it('keeps a valid step', () => {
    expect(resolveStep('time', 'new', [], allValid)).toBe('time')
    expect(resolveStep('alerts', 'full', [], allValid)).toBe('alerts')
  })

  it("can't skip ahead past an invalid budget or phone number", () => {
    expect(resolveStep('alerts', 'new', [], { budget: false, phone: false })).toBe('budget')
    expect(resolveStep('accounts', 'new', [], { budget: false, phone: true })).toBe('budget')
    expect(resolveStep('alerts', 'new', [], { budget: true, phone: false })).toBe('phone')
    expect(resolveStep('phone', 'new', [], { budget: true, phone: false })).toBe('phone')
  })

  it('single mode always shows the missing step', () => {
    expect(resolveStep('budget', 'single', ['phone'], { budget: false, phone: false })).toBe('phone')
    expect(resolveStep(null, 'single', ['phone'], allValid)).toBe('phone')
  })
})

describe('safeNext / onboardingUrl', () => {
  it('accepts paths on this site', () => {
    expect(safeNext('/watchlist')).toBe('/watchlist')
    expect(safeNext('/event/1?x=2')).toBe('/event/1?x=2')
  })

  it('rejects other sites and odd values', () => {
    for (const v of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'watchlist', '', null, undefined, '/a\nb']) {
      expect(safeNext(v)).toBeNull()
    }
  })

  it('rejects onboarding itself, so it never loops', () => {
    expect(safeNext('/onboarding?step=phone')).toBeNull()
  })

  it('drops an unsafe next from the URL', () => {
    expect(onboardingUrl('phone', '//evil.com')).toBe('/onboarding?step=phone')
  })
})

describe('prefill', () => {
  const TIME = [
    { value: '1 hour', minutes: 60 },
    { value: '3 hours', minutes: 180 },
    { value: '6 hours', minutes: 360 },
    { value: '12 hours', minutes: 720 },
  ]
  const PRESETS = [500, 1000, 2500, 5000]
  const source = {
    amountToBet: 1000,
    existingAccounts: ['caliente'],
    timeToSpendMinutes: 200,
    oddsAlerts: true,
    alerts: false,
    emailPreferences: { sportsAlerts: false, weeklyDigest: true, promotions: false },
    phoneNumber: '+525512345678',
  }

  it("fills every answer from the user's earlier values", () => {
    expect(prefillFromUser(source, { budgetPresets: PRESETS, timeOptions: TIME })).toEqual({
      amountToBet: '1000',
      customAmount: false,
      existingAccounts: ['caliente'],
      timeToSpend: '3 hours',
      oddsAlerts: true,
      alerts: false,
      sportsAlerts: false,
      weeklyDigest: true,
      promotions: false,
      phoneCountry: 'MX',
      phoneInput: '55 1234 5678',
    })
  })

  it('an amount that is not a preset is a custom amount', () => {
    expect(prefillFromUser({ ...source, amountToBet: 100 }, { budgetPresets: PRESETS, timeOptions: TIME })).toMatchObject({
      amountToBet: '100',
      customAmount: true,
    })
  })

  it('picks the closest time option', () => {
    expect(closestTimeOption(60, TIME).value).toBe('1 hour')
    expect(closestTimeOption(500, TIME).value).toBe('6 hours')
    expect(closestTimeOption(5000, TIME).value).toBe('12 hours')
  })

  it('splits a phone number into country and national number', () => {
    expect(splitPhone('+972521234567')).toEqual({ country: 'IL', national: '052-123-4567' })
    expect(splitPhone(null)).toEqual({ country: 'MX', national: '' })
    expect(splitPhone('garbage')).toEqual({ country: 'MX', national: '' })
  })
})

describe('isOnboardingIncompleteBody', () => {
  it("matches only the API's 403 Onboarding incomplete", () => {
    expect(isOnboardingIncompleteBody(403, { success: false, error: 'Onboarding incomplete', missingFields: ['phone'] })).toBe(true)
    expect(isOnboardingIncompleteBody(403, { error: 'Your account has been suspended' })).toBe(false)
    expect(isOnboardingIncompleteBody(400, { error: 'Onboarding incomplete' })).toBe(false)
    expect(isOnboardingIncompleteBody(403, null)).toBe(false)
  })
})

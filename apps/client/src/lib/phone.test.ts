import { describe, expect, it } from 'vitest'
import { PHONE_COUNTRIES, phoneErrorToSpanish, toE164 } from '@/lib/phone'

describe('toE164', () => {
  it('reads a Mexican number typed without a country code', () => {
    expect(toE164('55 1234 5678')).toBe('+525512345678')
    expect(toE164('(55) 1234-5678')).toBe('+525512345678')
  })

  it('reads a number typed with +52, 0052, or the old mobile 1', () => {
    expect(toE164('+52 55 1234 5678')).toBe('+525512345678')
    expect(toE164('0052 55 1234 5678')).toBe('+525512345678')
    expect(toE164('+52 1 55 1234 5678')).toBe('+525512345678')
  })

  it('reads a number without "+" as the chosen country', () => {
    expect(toE164('415 555 2671', 'US')).toBe('+14155552671')
  })

  it('a "+" number keeps its own country, whatever is chosen', () => {
    expect(toE164('+44 20 7946 0958', 'MX')).toBe('+442079460958')
  })

  it('rejects numbers that are too short, letters and empty input', () => {
    expect(toE164('12345')).toBeNull()
    expect(toE164('abc')).toBeNull()
    expect(toE164('')).toBeNull()
    expect(toE164('   ')).toBeNull()
  })

  it('rejects a number that is valid in another country only', () => {
    // A Spanish mobile: valid as ES, not as a Mexican number.
    expect(toE164('612 345 678', 'ES')).toBe('+34612345678')
    expect(toE164('612 345 678', 'MX')).toBeNull()
  })
})

describe('PHONE_COUNTRIES', () => {
  it('starts with Mexico, the default', () => {
    expect(PHONE_COUNTRIES[0]?.code).toBe('MX')
  })
})

describe('phoneErrorToSpanish', () => {
  it('translates the API phone errors and passes other messages through', () => {
    expect(phoneErrorToSpanish('phoneNumber is required')).toBe('Ingresa tu número de teléfono')
    expect(phoneErrorToSpanish('phoneNumber must be a valid phone number')).toBe('Ingresa un número de teléfono válido')
    expect(phoneErrorToSpanish('phoneCountry must be a valid country code (e.g. MX, US, ES)')).toBe('Elige un país válido')
    expect(phoneErrorToSpanish('Onboarding already completed')).toBe('Onboarding already completed')
  })
})

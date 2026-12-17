import { describe, expect, it } from 'vitest'
import { getCountryCallingCode } from 'libphonenumber-js/max'
import { FLAG_CODES } from '@/components/molecules/CountryFlag'
import { PHONE_COUNTRIES, countryOfTypedNumber, phoneErrorToSpanish, searchPhoneCountries, toE164 } from '@/lib/phone'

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
    expect(PHONE_COUNTRIES[0]).toMatchObject({ code: 'MX', iso3: 'MEX', name: 'México', dialCode: '+52' })
  })

  it('has 68 countries, no code repeated', () => {
    expect(PHONE_COUNTRIES).toHaveLength(68)
    expect(new Set(PHONE_COUNTRIES.map((c) => c.code)).size).toBe(68)
    expect(new Set(PHONE_COUNTRIES.map((c) => c.iso3)).size).toBe(68)
  })

  it('every country has a 3-letter code, a name, its real dial code and a flag', () => {
    for (const c of PHONE_COUNTRIES) {
      expect(c.iso3).toMatch(/^[A-Z]{3}$/)
      expect(c.name.length).toBeGreaterThan(2)
      expect(c.dialCode).toBe(`+${getCountryCallingCode(c.code)}`)
      expect(FLAG_CODES).toContain(c.code)
    }
    expect(FLAG_CODES).toHaveLength(68)
  })

  it('has all of South America', () => {
    const south = PHONE_COUNTRIES.filter((c) => c.region === 'Sudamérica').map((c) => c.iso3)
    expect(south.sort()).toEqual(['ARG', 'BOL', 'BRA', 'CHL', 'COL', 'ECU', 'GUY', 'PER', 'PRY', 'SUR', 'URY', 'VEN'])
  })

  it('keeps the regions together, sorted by 3-letter code inside each', () => {
    const regions = PHONE_COUNTRIES.map((c) => c.region).filter((r, i, all) => all.indexOf(r) === i)
    expect(regions).toEqual(['México', 'Norteamérica', 'Centroamérica y Caribe', 'Sudamérica', 'Europa', 'Medio Oriente', 'Asia y Oceanía', 'África'])
    for (const region of regions) {
      const codes = PHONE_COUNTRIES.filter((c) => c.region === region).map((c) => c.iso3)
      expect(codes).toEqual([...codes].sort())
    }
  })

  it('an Israeli mobile is valid with Israel picked and is sent as +972', () => {
    expect(toE164('052-555-1234', 'IL')).toBe('+972525551234')
  })
})

describe('searchPhoneCountries', () => {
  const codes = (q: string) => searchPhoneCountries(q).map((c) => c.iso3)

  it('finds by 3-letter code, 2-letter code, name with or without accents, and dial code', () => {
    expect(codes('isr')).toEqual(['ISR'])
    expect(codes('IL')).toContain('ISR')
    expect(codes('israel')).toEqual(['ISR'])
    expect(codes('mexico')).toEqual(['MEX'])
    expect(codes('méxico')).toEqual(['MEX'])
    expect(codes('brasil')).toEqual(['BRA'])
    expect(codes('972')).toEqual(['ISR'])
    expect(codes('+972')).toEqual(['ISR'])
    expect(codes('+1')).toEqual(expect.arrayContaining(['USA', 'CAN', 'PRI', 'DOM', 'JAM', 'TTO']))
  })

  it('an empty search returns everything; no match returns nothing', () => {
    expect(searchPhoneCountries('  ')).toHaveLength(68)
    expect(searchPhoneCountries('zzz')).toEqual([])
  })
})

describe('countryOfTypedNumber', () => {
  it('reads the country of a number typed with + or 00', () => {
    expect(countryOfTypedNumber('+972 52 555 1234')).toBe('IL')
    expect(countryOfTypedNumber('0055 11 91234 5678')).toBe('BR')
    expect(countryOfTypedNumber('+1 787 555 1234')).toBe('PR')
  })

  it('null without a country code or for a number still too short', () => {
    expect(countryOfTypedNumber('55 1234 5678')).toBeNull()
    expect(countryOfTypedNumber('+9')).toBeNull()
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

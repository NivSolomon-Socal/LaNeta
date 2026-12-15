import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

/**
 * Phone numbers for onboarding. Same library, version and metadata ("max") as the API
 * (@laneta/core/users/phone.ts), so a number accepted here is accepted there.
 */

export interface PhoneCountryOption {
  code: CountryCode
  name: string
  dialCode: string
  flag: string
}

/** Country picker for numbers typed without "+". Mexico first: it's the default. */
export const PHONE_COUNTRIES: PhoneCountryOption[] = [
  { code: 'MX', name: 'México', dialCode: '+52', flag: '🇲🇽' },
  { code: 'US', name: 'Estados Unidos', dialCode: '+1', flag: '🇺🇸' },
  { code: 'CO', name: 'Colombia', dialCode: '+57', flag: '🇨🇴' },
  { code: 'AR', name: 'Argentina', dialCode: '+54', flag: '🇦🇷' },
  { code: 'ES', name: 'España', dialCode: '+34', flag: '🇪🇸' },
  { code: 'CL', name: 'Chile', dialCode: '+56', flag: '🇨🇱' },
  { code: 'PE', name: 'Perú', dialCode: '+51', flag: '🇵🇪' },
]

export const DEFAULT_PHONE_COUNTRY: CountryCode = 'MX'

/**
 * The number in E.164 ("+525512345678"), or null if it isn't a valid number.
 * A number typed with "+" (or "00") is read as that country; otherwise as `country`.
 * Same cleanup as the API: spaces, dots, dashes and brackets are ignored, and the old
 * Mexican mobile "1" after +52 is dropped.
 */
export function toE164(input: string, country: CountryCode = DEFAULT_PHONE_COUNTRY): string | null {
  const compact = input
    .trim()
    .replace(/[\s().-]/g, '')
    .replace(/^00/, '+')
  if (!compact) return null
  const cleaned = compact.replace(/^\+521(\d{10})$/, '+52$1')
  const parsed = parsePhoneNumberFromString(cleaned, country)
  return parsed?.isValid() ? parsed.number : null
}

/** The API's English phone errors, in Spanish for the onboarding form. Other messages pass through. */
export function phoneErrorToSpanish(message: string): string {
  if (message === 'phoneNumber is required') return 'Ingresa tu número de teléfono'
  if (message === 'phoneNumber must be a valid phone number') return 'Ingresa un número de teléfono válido'
  if (message.startsWith('phoneCountry must be')) return 'Elige un país válido'
  return message
}

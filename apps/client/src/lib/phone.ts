import { getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

/**
 * Phone numbers for onboarding. Same library, version and metadata ("max") as the API
 * (@laneta/core/users/phone.ts), so a number accepted here is accepted there.
 */

export type PhoneRegion =
  | 'México'
  | 'Norteamérica'
  | 'Centroamérica y Caribe'
  | 'Sudamérica'
  | 'Europa'
  | 'Medio Oriente'
  | 'Asia y Oceanía'
  | 'África'

export interface PhoneCountryOption {
  /** ISO 3166-1 alpha-2: what the phone check and the API use. */
  code: CountryCode
  /** ISO 3166-1 alpha-3: what the picker shows. */
  iso3: string
  /** Spanish name. */
  name: string
  /** "+52": from libphonenumber-js, not typed by hand. */
  dialCode: string
  region: PhoneRegion
}

// [alpha-2, alpha-3, Spanish name], per region; sorted by alpha-3 inside each region.
const REGIONS: [PhoneRegion, [CountryCode, string, string][]][] = [
  ['México', [['MX', 'MEX', 'México']]],
  ['Norteamérica', [['CA', 'CAN', 'Canadá'], ['US', 'USA', 'Estados Unidos']]],
  ['Centroamérica y Caribe', [
    ['BZ', 'BLZ', 'Belice'], ['CR', 'CRI', 'Costa Rica'], ['CU', 'CUB', 'Cuba'], ['DO', 'DOM', 'República Dominicana'],
    ['GT', 'GTM', 'Guatemala'], ['HN', 'HND', 'Honduras'], ['JM', 'JAM', 'Jamaica'], ['NI', 'NIC', 'Nicaragua'],
    ['PA', 'PAN', 'Panamá'], ['PR', 'PRI', 'Puerto Rico'], ['SV', 'SLV', 'El Salvador'], ['TT', 'TTO', 'Trinidad y Tobago'],
  ]],
  ['Sudamérica', [
    ['AR', 'ARG', 'Argentina'], ['BO', 'BOL', 'Bolivia'], ['BR', 'BRA', 'Brasil'], ['CL', 'CHL', 'Chile'],
    ['CO', 'COL', 'Colombia'], ['EC', 'ECU', 'Ecuador'], ['GY', 'GUY', 'Guyana'], ['PE', 'PER', 'Perú'],
    ['PY', 'PRY', 'Paraguay'], ['SR', 'SUR', 'Surinam'], ['UY', 'URY', 'Uruguay'], ['VE', 'VEN', 'Venezuela'],
  ]],
  ['Europa', [
    ['AT', 'AUT', 'Austria'], ['BE', 'BEL', 'Bélgica'], ['CH', 'CHE', 'Suiza'], ['DE', 'DEU', 'Alemania'],
    ['DK', 'DNK', 'Dinamarca'], ['ES', 'ESP', 'España'], ['FI', 'FIN', 'Finlandia'], ['FR', 'FRA', 'Francia'],
    ['GB', 'GBR', 'Reino Unido'], ['GR', 'GRC', 'Grecia'], ['IE', 'IRL', 'Irlanda'], ['IT', 'ITA', 'Italia'],
    ['NL', 'NLD', 'Países Bajos'], ['NO', 'NOR', 'Noruega'], ['PL', 'POL', 'Polonia'], ['PT', 'PRT', 'Portugal'],
    ['RO', 'ROU', 'Rumania'], ['SE', 'SWE', 'Suecia'], ['UA', 'UKR', 'Ucrania'],
  ]],
  ['Medio Oriente', [
    ['AE', 'ARE', 'Emiratos Árabes Unidos'], ['EG', 'EGY', 'Egipto'], ['IL', 'ISR', 'Israel'],
    ['QA', 'QAT', 'Catar'], ['SA', 'SAU', 'Arabia Saudita'], ['TR', 'TUR', 'Turquía'],
  ]],
  ['Asia y Oceanía', [
    ['AU', 'AUS', 'Australia'], ['CN', 'CHN', 'China'], ['ID', 'IDN', 'Indonesia'], ['IN', 'IND', 'India'],
    ['JP', 'JPN', 'Japón'], ['KR', 'KOR', 'Corea del Sur'], ['MY', 'MYS', 'Malasia'], ['NZ', 'NZL', 'Nueva Zelanda'],
    ['PH', 'PHL', 'Filipinas'], ['SG', 'SGP', 'Singapur'], ['TH', 'THA', 'Tailandia'], ['VN', 'VNM', 'Vietnam'],
  ]],
  ['África', [['KE', 'KEN', 'Kenia'], ['MA', 'MAR', 'Marruecos'], ['NG', 'NGA', 'Nigeria'], ['ZA', 'ZAF', 'Sudáfrica']]],
]

/** The picker's countries: México first, then by region. */
export const PHONE_COUNTRIES: PhoneCountryOption[] = REGIONS.flatMap(([region, countries]) =>
  countries.map(([code, iso3, name]) => ({ code, iso3, name, region, dialCode: `+${getCountryCallingCode(code)}` }))
)

/** Lower case, no accents, no spaces: "México" → "mexico". */
const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '')

/** Countries matching a search by alpha-3 or alpha-2 code, Spanish name (accents optional) or dial code ("972", "+972"). */
export function searchPhoneCountries(query: string, countries: PhoneCountryOption[] = PHONE_COUNTRIES): PhoneCountryOption[] {
  const q = fold(query).replace(/^\+/, '')
  if (!q) return countries
  return countries.filter(
    (c) =>
      fold(c.iso3).startsWith(q) ||
      fold(c.code) === q ||
      fold(c.name).includes(q) ||
      c.dialCode.slice(1).startsWith(q)
  )
}

/**
 * The country of a number typed with "+" or "00" ("+972 52…" → IL), or null when the
 * number has no country code yet or its country isn't known.
 */
export function countryOfTypedNumber(input: string): CountryCode | null {
  const compact = input.trim().replace(/[\s().-]/g, '').replace(/^00/, '+')
  if (!compact.startsWith('+') || compact.length < 4) return null
  return parsePhoneNumberFromString(compact)?.country ?? null
}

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

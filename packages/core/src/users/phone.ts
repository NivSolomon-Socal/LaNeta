import { isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";

/**
 * Country used for numbers typed without a country code when the client sends no
 * `phoneCountry`. La Neta has one market today; when there are more, take this from
 * the user's market (packages/markets) instead of a constant.
 */
export const DEFAULT_PHONE_COUNTRY: CountryCode = "MX";

/** ISO 3166-1 alpha-2 code ("us", "US") → "US" if libphonenumber knows the country, else null. */
export function toPhoneCountry(code: string): CountryCode | null {
  const upper = code.trim().toUpperCase();
  return isSupportedCountry(upper) ? upper : null;
}

/**
 * Parses a user-typed phone number from any country into E.164 (e.g. "+525512345678"),
 * or null if it isn't a valid number. Validity is checked against libphonenumber's
 * numbering plans for the number's country, not just its length.
 *
 * - A number with a country code ("+44 …", or "00 44 …") is read as that country;
 *   `country` is ignored.
 * - A number without one is read as `country` (the client's country picker),
 *   defaulting to Mexico.
 *
 * Clients should preferably send E.164 from a phone input with a country picker;
 * `country` is the fallback for numbers typed without "+".
 */
export function normalizePhoneNumber(input: string, country: CountryCode = DEFAULT_PHONE_COUNTRY): string | null {
  const compact = input
    .trim()
    .replace(/[\s().-]/g, "")
    // "00" is the international prefix in most countries; a national number never starts with it.
    .replace(/^00/, "+");
  // Mexico dropped the mobile "1" after +52 in 2019, but people still type it: "+52 1 55 …" → "+52 55 …".
  const cleaned = compact.replace(/^\+521(\d{10})$/, "+52$1");
  const parsed = parsePhoneNumberFromString(cleaned, country);
  return parsed?.isValid() ? parsed.number : null;
}

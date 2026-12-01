import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";

export const DEFAULT_PHONE_COUNTRY: CountryCode = "MX";

/**
 * Parses a user-typed phone number into E.164 (e.g. "+525512345678"), or null if invalid.
 * Numbers without a "+" country code are read as `defaultCountry` (Mexico).
 */
export function normalizePhoneNumber(input: string, defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY): string | null {
  const compact = input.trim().replace(/[\s().-]/g, "");
  // Mexico dropped the mobile "1" after +52 in 2019, but people still type it: "+52 1 55 …" → "+52 55 …".
  const cleaned = compact.replace(/^(?:\+|00)521(\d{10})$/, "+52$1");
  const parsed = parsePhoneNumberFromString(cleaned, defaultCountry);
  return parsed?.isValid() ? parsed.number : null;
}

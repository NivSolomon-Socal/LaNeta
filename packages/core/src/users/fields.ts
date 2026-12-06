import { z } from "zod";
import { VALID_BETTING_BRANDS } from "./brands";
import { normalizePhoneNumber, toPhoneCountry } from "./phone";

// Field rules shared by onboarding (POST /api/user/onboarding) and profile
// editing (PATCH /api/user/me), so both accept and reject the same values.
// Error messages match laneta-server's so existing clients can show them unchanged.

/** "required": null/missing → "<field> is required". "optional": the field may be left out. */
export type FieldMode = "required" | "optional";

function typeError(field: string, expected: string, mode: FieldMode) {
  return (iss: { input: unknown }) =>
    iss.input == null && mode === "required" ? `${field} is required` : `${field} must be ${expected}`;
}

// The database column is an Int; a full day is the most anyone can spend.
const MAX_MINUTES_PER_DAY = 1440;

const BRANDS_ERROR = `existingAccounts must contain valid brand names: ${VALID_BETTING_BRANDS.join(", ")}`;

const TIME_ZONE_ERROR = "timeZone must be a valid IANA time zone (e.g. America/Mexico_City)";

/** Canonical IANA name ("america/mexico_city" → "America/Mexico_City"), or null if unknown. */
function canonicalTimeZone(tz: string): string | null {
  if (!tz.trim()) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export const PHONE_NUMBER_ERROR = "phoneNumber must be a valid phone number";
const PHONE_COUNTRY_ERROR = "phoneCountry must be a valid country code (e.g. MX, US, ES)";

/** The phone number as typed, not yet checked: for schemas that read it with a phoneCountry. */
export const rawPhoneNumberField = (mode: FieldMode) => z.string({ error: typeError("phoneNumber", "a string", mode) });

/** Any phone format a user might type → E.164 (Mexico is the default country). */
export const phoneNumberField = (mode: FieldMode) =>
  rawPhoneNumberField(mode).transform((value, ctx) => {
    const e164 = normalizePhoneNumber(value);
    if (!e164) {
      ctx.addIssue({ code: "custom", message: PHONE_NUMBER_ERROR });
      return z.NEVER;
    }
    return e164;
  });

/** Country for a number typed without "+" (ISO 3166-1 alpha-2, any case). Missing or null → undefined (Mexico). */
export const phoneCountryField = () =>
  z
    .string(PHONE_COUNTRY_ERROR)
    .transform((code, ctx) => {
      const country = toPhoneCountry(code);
      if (!country) {
        ctx.addIssue({ code: "custom", message: PHONE_COUNTRY_ERROR });
        return z.NEVER;
      }
      return country;
    })
    .nullish()
    .transform((country) => country ?? undefined);

export const nonNegativeNumberField = (field: string, mode: FieldMode) =>
  z
    .number({ error: typeError(field, "a non-negative number", mode) })
    .nonnegative(`${field} must be a non-negative number`);

export const amountToBetField = (mode: FieldMode) => nonNegativeNumberField("amountToBet", mode);

export const timeToSpendMinutesField = (mode: FieldMode) =>
  nonNegativeNumberField("timeToSpendMinutes", mode)
    .int("timeToSpendMinutes must be a whole number of minutes")
    .max(MAX_MINUTES_PER_DAY, `timeToSpendMinutes must be at most ${MAX_MINUTES_PER_DAY} (24 hours)`);

export const booleanField = (field: string, mode: FieldMode) =>
  z.boolean({ error: typeError(field, "a boolean", mode) });

export const timeZoneField = () =>
  z.string("timeZone must be a string").transform((value, ctx) => {
    const tz = canonicalTimeZone(value);
    if (!tz) {
      ctx.addIssue({ code: "custom", message: TIME_ZONE_ERROR });
      return z.NEVER;
    }
    return tz;
  });

/**
 * Onboarding's time zone: never fails. A known zone → canonical name; anything else
 * (unknown, empty, null, not a string) → undefined, so nothing is stored.
 * PATCH /me keeps the strict timeZoneField, as laneta-server answered 400 there.
 */
export const lenientTimeZoneField = () =>
  z.unknown().transform((value) => (typeof value === "string" ? (canonicalTimeZone(value) ?? undefined) : undefined));

const emailPreference = (key: string) => z.boolean(`emailPreferences.${key} must be a boolean`).optional();

/** Partial email preferences; unknown keys are rejected by name. */
export const emailPreferencesField = () =>
  z.strictObject(
    {
      sportsAlerts: emailPreference("sportsAlerts"),
      weeklyDigest: emailPreference("weeklyDigest"),
      promotions: emailPreference("promotions"),
    },
    {
      error: (iss) =>
        iss.code === "unrecognized_keys"
          ? iss.keys.map((k: string) => `emailPreferences.${k} is not a valid preference`).join("; ")
          : "emailPreferences must be an object",
    },
  );

export const existingAccountsField = () =>
  z
    .array(z.enum(VALID_BETTING_BRANDS, BRANDS_ERROR), BRANDS_ERROR)
    .transform((brands) => [...new Set(brands)]); // ["caliente", "caliente"] → ["caliente"]

/** One message per problem, split where a single issue lists several keys. */
export function issueMessages(error: z.ZodError): string[] {
  return [...new Set(error.issues.flatMap((i) => i.message.split("; ")))];
}

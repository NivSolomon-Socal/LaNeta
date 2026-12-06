import { z } from "zod";
import { VALID_BETTING_BRANDS } from "./brands";
import type { CountryCode } from "libphonenumber-js/max";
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

// laneta-server's PATCH /me message.
const TIME_ZONE_ERROR = "timeZone must be a string up to 64 characters";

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

/** The phone number as typed, not yet checked: validate it with phoneCheck and store it with withNormalizedPhone. */
export const rawPhoneNumberField = (mode: FieldMode) => z.string({ error: typeError("phoneNumber", "a string", mode) });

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

type PhoneFields = { phoneNumber?: string; phoneCountry?: CountryCode };

/**
 * Object-level check that phoneNumber is valid for phoneCountry (missing → Mexico):
 * `.refine(...phoneCheck)`. It runs even when other fields failed, so every problem is
 * reported at once, but only when phoneNumber is a string and phoneCountry is absent
 * or valid: otherwise those fields already have their own error.
 */
type PhoneCheck = [
  check: (d: PhoneFields) => boolean,
  params: { message: string; path: PropertyKey[]; when: (payload: { value: unknown }) => boolean },
];

export const phoneCheck: PhoneCheck = [
  (d: PhoneFields) => d.phoneNumber === undefined || normalizePhoneNumber(d.phoneNumber, d.phoneCountry) !== null,
  {
    message: PHONE_NUMBER_ERROR,
    path: ["phoneNumber"],
    when: ({ value }: { value: unknown }) => {
      if (typeof value !== "object" || value === null) return false;
      const { phoneNumber, phoneCountry } = value as { phoneNumber?: unknown; phoneCountry?: unknown };
      const countryOk =
        phoneCountry == null || (typeof phoneCountry === "string" && toPhoneCountry(phoneCountry) !== null);
      return typeof phoneNumber === "string" && countryOk;
    },
  },
];

/**
 * After phoneCheck: phoneNumber as E.164, phoneCountry dropped. phoneCountry is only
 * an input hint: the stored number carries its own country.
 */
export function withNormalizedPhone<T extends PhoneFields>({ phoneCountry, ...data }: T): Omit<T, "phoneCountry"> {
  if (data.phoneNumber === undefined) return data;
  return { ...data, phoneNumber: normalizePhoneNumber(data.phoneNumber, phoneCountry) as string };
}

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

/**
 * PATCH /me's time zone. Like laneta-server, a value that isn't a string of 1–64
 * characters is a 400. A known zone is stored under its canonical name; any other
 * string (e.g. the browser's "Etc/Unknown") is dropped, so the rest of the update
 * still saves and no unusable zone is stored.
 */
export const profileTimeZoneField = () =>
  z
    .string(TIME_ZONE_ERROR)
    .min(1, TIME_ZONE_ERROR)
    .max(64, TIME_ZONE_ERROR)
    .transform((value) => canonicalTimeZone(value) ?? undefined);

/**
 * Onboarding's time zone: never fails. A known zone → canonical name; anything else
 * (unknown, empty, null, not a string) → undefined, so nothing is stored.
 * PATCH /me uses profileTimeZoneField.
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

const EMAIL_PREFERENCE_KEYS = ["sportsAlerts", "weeklyDigest", "promotions"] as const;
type EmailPreferences = Partial<Record<(typeof EMAIL_PREFERENCE_KEYS)[number], boolean>>;

/**
 * PATCH /me's email preferences, as laneta-server read them: null or a non-object is
 * ignored, unknown keys are ignored, and a known key with a non-boolean value is
 * "<key> must be a boolean". Onboarding keeps the strict emailPreferencesField.
 */
export const lenientEmailPreferencesField = () =>
  z.unknown().transform((value, ctx): EmailPreferences | undefined => {
    if (typeof value !== "object" || value === null) return undefined;
    const prefs: EmailPreferences = {};
    for (const key of EMAIL_PREFERENCE_KEYS) {
      const pref = (value as Record<string, unknown>)[key];
      if (pref === undefined) continue;
      if (typeof pref !== "boolean") {
        ctx.addIssue({ code: "custom", message: `${key} must be a boolean` });
        continue;
      }
      prefs[key] = pref;
    }
    return prefs;
  });

export const existingAccountsField = () =>
  z
    .array(z.enum(VALID_BETTING_BRANDS, BRANDS_ERROR), BRANDS_ERROR)
    .transform((brands) => [...new Set(brands)]); // ["caliente", "caliente"] → ["caliente"]

/** One message per problem, split where a single issue lists several keys. */
export function issueMessages(error: z.ZodError): string[] {
  return [...new Set(error.issues.flatMap((i) => i.message.split("; ")))];
}

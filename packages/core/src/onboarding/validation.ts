import { z } from "zod";
import { DEFAULT_AMOUNT_TO_BET } from "../users/defaults";
import { VALID_BETTING_BRANDS } from "./brands";
import { normalizePhoneNumber, toPhoneCountry } from "./phone";

// Error messages match laneta-server's so existing clients can show them unchanged.
const requiredNumber = (field: string) =>
  z
    .number({ error: (iss) => (iss.input == null ? `${field} is required` : `${field} must be a non-negative number`) })
    .nonnegative(`${field} must be a non-negative number`);

const BRANDS_ERROR = `existingAccounts must contain valid brand names: ${VALID_BETTING_BRANDS.join(", ")}`;

const emailPreference = (key: string) => z.boolean(`emailPreferences.${key} must be a boolean`).optional();

const PHONE_COUNTRY_ERROR = "phoneCountry must be a valid country code (e.g. MX, US, ES)";
const PHONE_ERROR = "phoneNumber must be a valid phone number";

// The database column is an Int; a full day is the most anyone can spend.
const MAX_MINUTES_PER_DAY = 1440;

/** Canonical IANA name ("america/mexico_city" → "America/Mexico_City"), or null if unknown. */
function canonicalTimeZone(tz: string): string | null {
  if (!tz.trim()) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

// Unknown top-level fields are ignored (as before); unknown email preferences are rejected.
const onboardingSchema = z.object(
  {
  // Checked against phoneCountry below, once both fields are known.
  phoneNumber: z.string({
    error: (iss) => (iss.input == null ? "phoneNumber is required" : "phoneNumber must be a string"),
  }),
  // Country for a number typed without "+" (ISO 3166-1 alpha-2, any case). Missing or null → Mexico.
  phoneCountry: z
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
    .transform((country) => country ?? undefined),
  // Optional: missing or null → DEFAULT_AMOUNT_TO_BET. A value that is sent must be valid (0 is allowed).
  amountToBet: requiredNumber("amountToBet")
    .nullish()
    .transform((amount) => amount ?? DEFAULT_AMOUNT_TO_BET),
  timeToSpendMinutes: requiredNumber("timeToSpendMinutes")
    .int("timeToSpendMinutes must be a whole number of minutes")
    .max(MAX_MINUTES_PER_DAY, `timeToSpendMinutes must be at most ${MAX_MINUTES_PER_DAY} (24 hours)`),
  alerts: z.boolean({ error: (iss) => (iss.input == null ? "alerts is required" : "alerts must be a boolean") }),
  // Lenient like laneta-server: the client sends whatever the browser reports, which can
  // be unusable (e.g. "Etc/Unknown"). An unknown, empty, null or non-string value is
  // dropped, so the stored time zone stays as it is, instead of failing onboarding.
  timeZone: z
    .unknown()
    .transform((value) => (typeof value === "string" ? (canonicalTimeZone(value) ?? undefined) : undefined))
    .optional(),
  emailPreferences: z
    .strictObject(
      {
        sportsAlerts: emailPreference("sportsAlerts"),
        weeklyDigest: emailPreference("weeklyDigest"),
        promotions: emailPreference("promotions"),
      },
      { error: (iss) => (iss.code === "unrecognized_keys"
          ? iss.keys.map((k: string) => `emailPreferences.${k} is not a valid preference`).join("; ")
          : "emailPreferences must be an object") },
    )
    .optional(),
  existingAccounts: z
    .array(z.enum(VALID_BETTING_BRANDS, BRANDS_ERROR), BRANDS_ERROR)
    .transform((brands) => [...new Set(brands)]) // ["caliente", "caliente"] → ["caliente"]
    .optional(),
  },
  { error: "Request body must be a JSON object" },
)
  // Runs even when other fields failed (so every problem is reported at once), but only
  // when phoneNumber is a string and phoneCountry is absent or valid: otherwise those
  // fields already have their own error.
  .refine((d) => normalizePhoneNumber(d.phoneNumber, d.phoneCountry) !== null, {
    message: PHONE_ERROR,
    path: ["phoneNumber"],
    when: ({ value }) => {
      if (typeof value !== "object" || value === null) return false;
      const { phoneNumber, phoneCountry } = value as { phoneNumber?: unknown; phoneCountry?: unknown };
      const countryOk = phoneCountry == null || (typeof phoneCountry === "string" && toPhoneCountry(phoneCountry) !== null);
      return typeof phoneNumber === "string" && countryOk;
    },
  })
  // Stored as E.164. phoneCountry is only an input hint: the number itself carries the country.
  .transform(({ phoneCountry, ...data }) => ({
    ...data,
    phoneNumber: normalizePhoneNumber(data.phoneNumber, phoneCountry) as string,
  }));

export type OnboardingInput = z.output<typeof onboardingSchema>;

export type OnboardingValidation =
  | { ok: true; data: OnboardingInput }
  | { ok: false; details: string[] };

export function validateOnboarding(body: unknown): OnboardingValidation {
  const result = onboardingSchema.safeParse(body);
  if (result.success) return { ok: true, data: result.data };
  // One message per problem, split where a single issue lists several keys.
  const details = [...new Set(result.error.issues.flatMap((i) => i.message.split("; ")))];
  return { ok: false, details };
}

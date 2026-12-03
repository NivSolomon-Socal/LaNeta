import { z } from "zod";
import { VALID_BETTING_BRANDS } from "./brands";
import { normalizePhoneNumber } from "./phone";

// Error messages match laneta-server's so existing clients can show them unchanged.
const requiredNumber = (field: string) =>
  z
    .number({ error: (iss) => (iss.input == null ? `${field} is required` : `${field} must be a non-negative number`) })
    .nonnegative(`${field} must be a non-negative number`);

const BRANDS_ERROR = `existingAccounts must contain valid brand names: ${VALID_BETTING_BRANDS.join(", ")}`;

const emailPreference = (key: string) => z.boolean(`emailPreferences.${key} must be a boolean`).optional();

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
  phoneNumber: z
    .string({ error: (iss) => (iss.input == null ? "phoneNumber is required" : "phoneNumber must be a string") })
    .transform((value, ctx) => {
      const e164 = normalizePhoneNumber(value);
      if (!e164) {
        ctx.addIssue({ code: "custom", message: "phoneNumber must be a valid phone number" });
        return z.NEVER;
      }
      return e164;
    }),
  amountToBet: requiredNumber("amountToBet"),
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
);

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

import { z } from "zod";
import { DEFAULT_AMOUNT_TO_BET } from "../users/defaults";
import {
  amountToBetField,
  booleanField,
  emailPreferencesField,
  existingAccountsField,
  issueMessages,
  lenientTimeZoneField,
  phoneCheck,
  phoneCountryField,
  rawPhoneNumberField,
  timeToSpendMinutesField,
  withNormalizedPhone,
} from "../users/fields";

// Unknown top-level fields are ignored (as before); unknown email preferences are rejected.
const onboardingSchema = z.object(
  {
    // Checked against phoneCountry below, once both fields are known.
    phoneNumber: rawPhoneNumberField("required"),
    phoneCountry: phoneCountryField(),
    // Optional: missing or null → DEFAULT_AMOUNT_TO_BET. A value that is sent must be valid (0 is allowed).
    amountToBet: amountToBetField("optional")
      .nullish()
      .transform((amount) => amount ?? DEFAULT_AMOUNT_TO_BET),
    timeToSpendMinutes: timeToSpendMinutesField("required"),
    // Email-alerts flag (hot-game emails, campaigns).
    alerts: booleanField("alerts", "required"),
    // Odds alerts (watchlist movements). Optional: a client that doesn't send it keeps the default (on).
    oddsAlerts: booleanField("oddsAlerts", "optional").optional(),
    // Lenient like laneta-server's onboarding: the client sends whatever the browser
    // reports, which can be unusable (e.g. "Etc/Unknown"). Such a value is dropped,
    // so the stored time zone stays as it is, instead of failing onboarding.
    timeZone: lenientTimeZoneField().optional(),
    emailPreferences: emailPreferencesField().optional(),
    existingAccounts: existingAccountsField().optional(),
  },
  { error: "Request body must be a JSON object" },
)
  .refine(...phoneCheck)
  // Stored as E.164; the required phoneNumber passed phoneCheck, so it is a string.
  .transform((data) => withNormalizedPhone(data) as Omit<typeof data, "phoneCountry">);

export type OnboardingInput = z.output<typeof onboardingSchema>;

export type OnboardingValidation =
  | { ok: true; data: OnboardingInput }
  | { ok: false; details: string[] };

export function validateOnboarding(body: unknown): OnboardingValidation {
  const result = onboardingSchema.safeParse(body);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, details: issueMessages(result.error) };
}

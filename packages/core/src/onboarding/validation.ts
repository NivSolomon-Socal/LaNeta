import { z } from "zod";
import {
  amountToBetField,
  booleanField,
  emailPreferencesField,
  existingAccountsField,
  issueMessages,
  phoneNumberField,
  lenientTimeZoneField,
  timeToSpendMinutesField,
} from "../users/fields";

// Unknown top-level fields are ignored (as before); unknown email preferences are rejected.
const onboardingSchema = z.object(
  {
    phoneNumber: phoneNumberField("required"),
    amountToBet: amountToBetField("required"),
    timeToSpendMinutes: timeToSpendMinutesField("required"),
    alerts: booleanField("alerts", "required"),
    // Lenient like laneta-server's onboarding: the client sends whatever the browser
    // reports, which can be unusable (e.g. "Etc/Unknown"). Such a value is dropped,
    // so the stored time zone stays as it is, instead of failing onboarding.
    timeZone: lenientTimeZoneField().optional(),
    emailPreferences: emailPreferencesField().optional(),
    existingAccounts: existingAccountsField().optional(),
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
  return { ok: false, details: issueMessages(result.error) };
}

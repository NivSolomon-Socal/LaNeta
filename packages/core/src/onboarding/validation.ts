import { z } from "zod";
import { DEFAULT_AMOUNT_TO_BET } from "../users/defaults";
import {
  amountToBetField,
  booleanField,
  emailPreferencesField,
  existingAccountsField,
  issueMessages,
  lenientTimeZoneField,
  PHONE_NUMBER_ERROR,
  phoneCountryField,
  rawPhoneNumberField,
  timeToSpendMinutesField,
} from "../users/fields";
import { normalizePhoneNumber, toPhoneCountry } from "../users/phone";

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
    alerts: booleanField("alerts", "required"),
    // Lenient like laneta-server's onboarding: the client sends whatever the browser
    // reports, which can be unusable (e.g. "Etc/Unknown"). Such a value is dropped,
    // so the stored time zone stays as it is, instead of failing onboarding.
    timeZone: lenientTimeZoneField().optional(),
    emailPreferences: emailPreferencesField().optional(),
    existingAccounts: existingAccountsField().optional(),
  },
  { error: "Request body must be a JSON object" },
)
  // Runs even when other fields failed (so every problem is reported at once), but only
  // when phoneNumber is a string and phoneCountry is absent or valid: otherwise those
  // fields already have their own error.
  .refine((d) => normalizePhoneNumber(d.phoneNumber, d.phoneCountry) !== null, {
    message: PHONE_NUMBER_ERROR,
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
  return { ok: false, details: issueMessages(result.error) };
}

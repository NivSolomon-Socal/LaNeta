import { z } from "zod";
import {
  amountToBetField,
  booleanField,
  existingAccountsField,
  issueMessages,
  lenientEmailPreferencesField,
  phoneCheck,
  phoneCountryField,
  profileTimeZoneField,
  timeToSpendMinutesField,
  withNormalizedPhone,
} from "../users/fields";

const LANGUAGES = ["spanish", "english"] as const;

// Onboarding requires a phone number, so a profile update can replace it but not remove it.
const PHONE_REMOVAL_ERROR = "phoneNumber can't be removed, only changed to another valid number";

/** null, "" or only spaces → PHONE_REMOVAL_ERROR; any other string is checked by phoneCheck. */
const phoneNumberUpdateField = () =>
  z
    .string({ error: (iss) => (iss.input === null ? PHONE_REMOVAL_ERROR : "phoneNumber must be a string") })
    .refine((value) => value.trim() !== "", PHONE_REMOVAL_ERROR);
const NAME_MAX = 50;

const nameField = (field: "firstName" | "lastName", min: number) => {
  const lengthError =
    min > 0 ? `${field} must be between ${min} and ${NAME_MAX} characters` : `${field} must be at most ${NAME_MAX} characters`;
  return z
    .string(`${field} must be a string`)
    .trim()
    .min(min, lengthError)
    .max(NAME_MAX, lengthError);
};

// PATCH /api/user/me: any subset of these. Unknown top-level fields are ignored (as before).
const profileSchema = z.object(
  {
    firstName: nameField("firstName", 1).optional(),
    lastName: nameField("lastName", 0).optional(),
    // Checked against phoneCountry (missing → Mexico) by phoneCheck below.
    phoneNumber: phoneNumberUpdateField().optional(),
    phoneCountry: phoneCountryField(),
    timeZone: profileTimeZoneField().optional(),
    language: z.enum(LANGUAGES, "language must be spanish or english").optional(),
    existingAccounts: existingAccountsField().optional(),
    amountToBet: amountToBetField("optional").optional(),
    timeToSpendMinutes: timeToSpendMinutesField("optional").optional(),
    alerts: booleanField("alerts", "optional").optional(),
    emailPreferences: lenientEmailPreferencesField().optional(),
  },
  { error: "Request body must be a JSON object" },
)
  .refine(...phoneCheck)
  .transform(withNormalizedPhone);

export type ProfileUpdate = z.output<typeof profileSchema>;

export type ProfileValidation = { ok: true; data: ProfileUpdate } | { ok: false; details: string[] };

export function validateProfileUpdate(body: unknown): ProfileValidation {
  const result = profileSchema.safeParse(body);
  if (!result.success) return { ok: false, details: issueMessages(result.error) };

  const data = result.data;
  const prefs = data.emailPreferences ?? {};
  const hasField =
    Object.entries(data).some(([key, value]) => key !== "emailPreferences" && value !== undefined) ||
    Object.values(prefs).some((value) => value !== undefined);
  if (!hasField) return { ok: false, details: ["No valid fields to update"] };

  return { ok: true, data };
}

// ---- PATCH /api/user/tracking ----

const TRACKING_MAX = 255;

// Empty strings count as "not sent" (laneta-server checked truthiness).
const trackingField = (field: string) =>
  z
    .string(`${field} must be a string`)
    .trim()
    .max(TRACKING_MAX, `${field} must be at most ${TRACKING_MAX} characters`)
    .transform((value) => value || undefined)
    .nullish()
    .transform((value) => value ?? undefined);

const trackingSchema = z.object(
  {
    clickId: trackingField("clickId"),
    network: trackingField("network"),
    area: trackingField("area"),
  },
  { error: "Request body must be a JSON object" },
);

export type TrackingInput = Partial<z.output<typeof trackingSchema>>;

export type TrackingValidation = { ok: true; data: TrackingInput } | { ok: false; details: string[] };

export function validateTracking(body: unknown): TrackingValidation {
  const result = trackingSchema.safeParse(body);
  if (!result.success) return { ok: false, details: issueMessages(result.error) };
  if (!result.data.clickId && !result.data.network) return { ok: false, details: ["clickId or network required"] };
  return { ok: true, data: result.data };
}

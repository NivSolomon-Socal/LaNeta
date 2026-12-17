import type { AuthUser } from "./select";

/**
 * Onboarding steps that collect a required field, in onboarding order. The values
 * are the client's `/onboarding?step=` names, so a missing field maps straight to
 * the step that asks for it.
 */
export const REQUIRED_ONBOARDING_STEPS = ["time", "phone", "alerts"] as const;
export type RequiredOnboardingStep = (typeof REQUIRED_ONBOARDING_STEPS)[number];

type OnboardingFields = Pick<AuthUser, "onboardingCompleted" | "phoneNumber"> & {
  preferences: object | null;
};

/**
 * The required onboarding fields the user has no value for, in onboarding order.
 * - Onboarding not completed: every required step (the full flow is still ahead).
 *   New users already have a preferences row with defaults, so the row alone
 *   doesn't show that they answered.
 * - Completed: "phone" when phoneNumber is empty (users from before it was
 *   required), and "time" + "alerts" when there is no preferences row (their
 *   columns have database defaults, so having the row means they were answered).
 * Empty means the user may use the app.
 */
export function missingOnboardingFields(user: OnboardingFields): RequiredOnboardingStep[] {
  if (!user.onboardingCompleted) return [...REQUIRED_ONBOARDING_STEPS];
  const missing = new Set<RequiredOnboardingStep>();
  if (!user.preferences) {
    missing.add("time");
    missing.add("alerts");
  }
  if (!user.phoneNumber?.trim()) missing.add("phone");
  return REQUIRED_ONBOARDING_STEPS.filter((step) => missing.has(step));
}

/** True when the user has every required onboarding field. */
export function isOnboardingComplete(user: OnboardingFields): boolean {
  return missingOnboardingFields(user).length === 0;
}

import { DEFAULT_AMOUNT_TO_BET } from "./defaults";
import { missingOnboardingFields } from "./missing-fields";
import type { AuthUser } from "./select";

// Response shape of GET /api/user/me: laneta-server's formatUserResponse plus
// phoneNumber and missingFields (new; additive, so existing frontends keep working).
// missingFields: required onboarding fields without a value, as /onboarding?step= names.
export function formatUserResponse(user: AuthUser) {
  const prefs = user.preferences;
  return {
    id: user.id,
    clerkId: user.clerkId,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    imageUrl: user.imageUrl,
    phoneNumber: user.phoneNumber ?? null,
    timeZone: user.timeZone ?? null,
    language: prefs?.language ?? "spanish",
    amountToBet: prefs?.amountToBet ?? DEFAULT_AMOUNT_TO_BET,
    timeToSpendMinutes: prefs?.timeToSpendMinutes ?? 60,
    alerts: prefs?.alerts ?? true,
    oddsAlerts: prefs?.oddsAlerts ?? true,
    existingAccounts: prefs?.existingAccounts ?? [],
    emailPreferences: {
      sportsAlerts: prefs?.sportsAlerts ?? true,
      weeklyDigest: prefs?.weeklyDigest ?? false,
      // Deliberately false, as in laneta-server: with no preferences row there is no
      // recorded consent to promotional email. New users get a row with promotions true.
      promotions: prefs?.promotions ?? false,
    },
    subscription: user.subscription,
    onboardingCompleted: user.onboardingCompleted,
    missingFields: missingOnboardingFields(user),
    clickId: user.clickId || null,
    network: user.network || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}


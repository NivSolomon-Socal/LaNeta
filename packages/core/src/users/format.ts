import type { AuthUser } from "./select";

// Response shape of GET /api/user/me, kept identical to laneta-server's
// formatUserResponse so the existing frontends keep working.
export function formatUserResponse(user: AuthUser) {
  const prefs = user.preferences;
  return {
    id: user.id,
    clerkId: user.clerkId,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    imageUrl: user.imageUrl,
    timeZone: user.timeZone ?? null,
    language: prefs?.language ?? "spanish",
    amountToBet: prefs?.amountToBet ?? 0,
    timeToSpendMinutes: prefs?.timeToSpendMinutes ?? 60,
    alerts: prefs?.alerts ?? true,
    existingAccounts: prefs?.existingAccounts ?? [],
    emailPreferences: {
      sportsAlerts: prefs?.sportsAlerts ?? true,
      weeklyDigest: prefs?.weeklyDigest ?? false,
      promotions: prefs?.promotions ?? false,
    },
    subscription: user.subscription,
    onboardingCompleted: user.onboardingCompleted,
    clickId: user.clickId || null,
    network: user.network || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export type UserResponse = ReturnType<typeof formatUserResponse>;

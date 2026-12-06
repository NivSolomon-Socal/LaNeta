import { prisma, type PrismaClient } from "@laneta/db";
import { AUTH_USER_SELECT, type AuthUser } from "../users/select";
import type { OnboardingInput } from "./validation";

export type CompleteOnboardingResult =
  | { status: "completed"; user: AuthUser }
  | { status: "already_completed" };

/**
 * Saves the onboarding answers and marks onboarding complete, atomically.
 * The "not completed yet" check is part of the same write, so two simultaneous
 * submissions can't both succeed (laneta-server checked first, then wrote).
 *
 * The transaction holds only the two writes; the user is read back after it
 * commits, so the row lock is released as early as possible.
 *
 * 0 rows claimed also covers a user id that doesn't exist. The route rules that
 * out first (no user row → 404), so here it only means "already completed".
 */
export async function completeOnboarding(
  userId: string,
  input: OnboardingInput,
  db: PrismaClient = prisma,
): Promise<CompleteOnboardingResult> {
  const claimed = await db.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id: userId, onboardingCompleted: false },
      data: {
        onboardingCompleted: true,
        onboardingCompletedAt: new Date(),
        phoneNumber: input.phoneNumber,
        ...(input.timeZone && { timeZone: input.timeZone }),
      },
    });
    if (count === 0) return false;

    const prefs = input.emailPreferences ?? {};
    const preferences = {
      amountToBet: input.amountToBet,
      timeToSpendMinutes: input.timeToSpendMinutes,
      alerts: input.alerts,
      ...(input.existingAccounts && { existingAccounts: [...input.existingAccounts] }),
      ...(prefs.sportsAlerts !== undefined && { sportsAlerts: prefs.sportsAlerts }),
      ...(prefs.weeklyDigest !== undefined && { weeklyDigest: prefs.weeklyDigest }),
      ...(prefs.promotions !== undefined && { promotions: prefs.promotions }),
    };
    // Upsert: a user created before preferences existed still gets a row.
    await tx.userPreferences.upsert({
      where: { userId },
      update: preferences,
      create: { userId, ...preferences },
    });

    return true;
  });
  if (!claimed) return { status: "already_completed" };

  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: AUTH_USER_SELECT });
  return { status: "completed", user };
}

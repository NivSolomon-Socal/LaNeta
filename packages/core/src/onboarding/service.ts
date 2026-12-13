import { prisma, type PrismaClient } from "@laneta/db";
import { awardReferrerInTx } from "../rewards/referrals";
import { AUTH_USER_SELECT, type AuthUser } from "../users/select";
import type { OnboardingInput } from "./validation";

export type CompleteOnboardingResult =
  | { status: "completed"; user: AuthUser }
  | { status: "already_completed" }
  // No ACTIVE user with this id: never existed, removed, or soft-deleted (status DELETED).
  | { status: "not_found" };

/**
 * Saves the onboarding answers and marks onboarding complete, atomically.
 * The "not completed yet" check is part of the same write, so two simultaneous
 * submissions can't both succeed (laneta-server checked first, then wrote).
 *
 * A user who applied a referral code (User.referralAppliedAt) pays their
 * referrer in the same transaction (awardReferrerInTx: once, only while the
 * referral task is active). A skipped award never fails the onboarding; a
 * database error fails both, and the retry does both.
 *
 * The transaction holds only the writes; the user is read back after it
 * commits, so the row lock is released as early as possible.
 *
 * Only ACTIVE users are claimed: a deleted user never gets onboarding completed,
 * even if it was deleted after the route's auth check. When nothing is claimed, a
 * second read tells "already completed" apart from "no active user" (not_found).
 */
export async function completeOnboarding(
  userId: string,
  input: OnboardingInput,
  db: PrismaClient = prisma,
): Promise<CompleteOnboardingResult> {
  const claimed = await db.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id: userId, status: "ACTIVE", onboardingCompleted: false },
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

    // A referee who applied a referral code pays their referrer now; commits with the onboarding.
    await awardReferrerInTx(tx, userId);

    return true;
  });
  if (!claimed) {
    const active = await db.user.findFirst({ where: { id: userId, status: "ACTIVE" }, select: { id: true } });
    return active ? { status: "already_completed" } : { status: "not_found" };
  }

  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: AUTH_USER_SELECT });
  return { status: "completed", user };
}

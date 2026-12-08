import { prisma, type PrismaClient } from "@laneta/db";
import { AUTH_USER_SELECT, type AuthUser } from "../users/select";
import type { ProfileUpdate, TrackingInput } from "./validation";

/** Fields of ProfileUpdate that Clerk also stores; the route pushes them to Clerk before updateProfile commits. */
export function clerkNameUpdate(input: ProfileUpdate): { firstName?: string; lastName?: string } | null {
  const update = {
    ...(input.firstName !== undefined && { firstName: input.firstName }),
    ...(input.lastName !== undefined && { lastName: input.lastName }),
  };
  return Object.keys(update).length > 0 ? update : null;
}

/**
 * Preferences a row created here must start with, so creating it doesn't change what the
 * user agreed to. With no row, formatUserResponse shows promotions as false (no recorded
 * consent, as in laneta-server), but the column defaults to true.
 */
const NO_CONSENT_DEFAULTS = { promotions: false } as const;

export type UpdateProfileOptions = {
  /**
   * Runs inside the transaction, after every write succeeded and before the commit
   * (e.g. pushing the name to Clerk). If it throws, nothing is saved and its error
   * is rethrown; if a write fails, it never runs.
   */
  beforeCommit?: () => Promise<unknown>;
};

// Room for beforeCommit's network call; Prisma's default is 5s. Callers must give
// that call a shorter time limit (PATCH /me allows Clerk 5s), so it ends before this does.
const TRANSACTION_TIMEOUT_MS = 10_000;

/**
 * Saves a partial profile update (user row + preferences) in one transaction
 * and returns the updated user. Creates the preferences row if it's missing
 * (laneta-server answered 500 in that case).
 */
export async function updateProfile(
  userId: string,
  input: ProfileUpdate,
  { beforeCommit }: UpdateProfileOptions = {},
  db: PrismaClient = prisma,
): Promise<AuthUser> {
  const userData = {
    ...(input.firstName !== undefined && { firstName: input.firstName }),
    ...(input.lastName !== undefined && { lastName: input.lastName }),
    ...(input.phoneNumber !== undefined && { phoneNumber: input.phoneNumber }),
    ...(input.timeZone !== undefined && { timeZone: input.timeZone }),
  };
  const email = input.emailPreferences ?? {};
  const prefData = {
    ...(input.language !== undefined && { language: input.language }),
    ...(input.existingAccounts !== undefined && { existingAccounts: [...input.existingAccounts] }),
    ...(input.amountToBet !== undefined && { amountToBet: input.amountToBet }),
    ...(input.timeToSpendMinutes !== undefined && { timeToSpendMinutes: input.timeToSpendMinutes }),
    ...(input.alerts !== undefined && { alerts: input.alerts }),
    ...(email.sportsAlerts !== undefined && { sportsAlerts: email.sportsAlerts }),
    ...(email.weeklyDigest !== undefined && { weeklyDigest: email.weeklyDigest }),
    ...(email.promotions !== undefined && { promotions: email.promotions }),
  };

  return db.$transaction(async (tx) => {
    if (Object.keys(userData).length > 0) {
      await tx.user.update({ where: { id: userId }, data: userData });
    }
    if (Object.keys(prefData).length > 0) {
      await tx.userPreferences.upsert({
        where: { userId },
        update: prefData,
        create: { userId, ...NO_CONSENT_DEFAULTS, ...prefData },
      });
    }
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: AUTH_USER_SELECT });
    await beforeCommit?.();
    return user;
  }, { timeout: TRANSACTION_TIMEOUT_MS });
}

/**
 * First-touch affiliate attribution: each of clickId, network and referredBy
 * (from `area`) is set only while it's still empty. One UPDATE with COALESCE,
 * so simultaneous requests can't overwrite each other (laneta-server checked
 * a snapshot of the user, then wrote). An empty string counts as empty, as it
 * did in laneta-server (`!user.clickId`) and does in formatUserResponse.
 * Returns false if the user doesn't exist.
 */
export async function saveTracking(userId: string, input: TrackingInput, db: PrismaClient = prisma): Promise<boolean> {
  const count = await db.$executeRaw`
    UPDATE "User" SET
      "clickId"    = COALESCE(NULLIF("clickId", ''), ${input.clickId ?? null}, "clickId"),
      "network"    = COALESCE(NULLIF("network", ''), ${input.network ?? null}, "network"),
      "referredBy" = COALESCE(NULLIF("referredBy", ''), ${input.area ?? null}, "referredBy"),
      "updatedAt"  = NOW()
    WHERE "id" = ${userId}`;
  return count > 0;
}

/**
 * Flips the alerts preference in a single statement and returns the new value.
 * Two quick taps flip it twice (laneta-server read the value, then wrote its
 * opposite, so both taps could write the same value). A missing preferences
 * row is created with alerts off, since the default is on, and promotions off
 * (see NO_CONSENT_DEFAULTS).
 */
export async function toggleAlerts(userId: string, db: PrismaClient = prisma): Promise<boolean> {
  const rows = await db.$queryRaw<{ alerts: boolean }[]>`
    INSERT INTO "UserPreferences" ("id", "userId", "alerts", "promotions", "updatedAt")
    VALUES (gen_random_uuid()::text, ${userId}, false, ${NO_CONSENT_DEFAULTS.promotions}, NOW())
    ON CONFLICT ("userId") DO UPDATE
      SET "alerts" = NOT "UserPreferences"."alerts", "updatedAt" = NOW()
    RETURNING "alerts"`;
  return rows[0]!.alerts;
}

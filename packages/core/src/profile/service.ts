import { prisma, type PrismaClient } from "@laneta/db";
import { AUTH_USER_SELECT, type AuthUser } from "../users/select";
import type { ProfileUpdate, TrackingInput } from "./validation";

/** Fields of ProfileUpdate that Clerk also stores; the route pushes them to Clerk before calling updateProfile. */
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

/**
 * Saves a partial profile update (user row + preferences) in one transaction
 * and returns the updated user. Creates the preferences row if it's missing
 * (laneta-server answered 500 in that case). The transaction holds only these
 * writes: callers make any network call (e.g. Clerk) before calling this, so
 * row locks and the pooled connection are held for milliseconds.
 */
export async function updateProfile(
  userId: string,
  input: ProfileUpdate,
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
    ...(input.oddsAlerts !== undefined && { oddsAlerts: input.oddsAlerts }),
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
    return tx.user.findUniqueOrThrow({ where: { id: userId }, select: AUTH_USER_SELECT });
  });
}

/**
 * First-touch affiliate attribution, with the partner kept as one set: clickId and
 * network are written together, and only while the user has neither, so a later
 * partner can't complete a half-set one (laneta-server filled each field on its own,
 * which could pair one partner's network with another's click id). referredBy (from
 * `area`) fills only while empty and only with that first partner, and never replaces
 * a referral code saved at sign-up. One UPDATE, evaluated on the current row, so
 * simultaneous requests can't overwrite each other. An empty string counts as empty,
 * as it did in laneta-server (`!user.clickId`) and does in formatUserResponse.
 * Returns false if the user doesn't exist.
 */
export async function saveTracking(userId: string, input: TrackingInput, db: PrismaClient = prisma): Promise<boolean> {
  const count = await db.$executeRaw`
    UPDATE "User" SET
      "clickId"    = CASE WHEN COALESCE("clickId", '') = '' AND COALESCE("network", '') = ''
                     THEN COALESCE(${input.clickId ?? null}, "clickId") ELSE "clickId" END,
      "network"    = CASE WHEN COALESCE("clickId", '') = '' AND COALESCE("network", '') = ''
                     THEN COALESCE(${input.network ?? null}, "network") ELSE "network" END,
      "referredBy" = CASE WHEN COALESCE("clickId", '') = '' AND COALESCE("network", '') = ''
                     THEN COALESCE(NULLIF("referredBy", ''), ${input.area ?? null}, "referredBy") ELSE "referredBy" END,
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

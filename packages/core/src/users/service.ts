import { Prisma, prisma, type PrismaClient } from "@laneta/db";
import { AUTH_USER_SELECT, type AuthUser } from "./select";
import { DEFAULT_AMOUNT_TO_BET } from "./defaults";
import type { ClerkUserInput, ClerkUserUpdate } from "./types";

// Defaults for a new user's preferences (same as laneta-server, except amountToBet:
// 100 instead of 0).
const DEFAULT_PREFERENCES = {
  amountToBet: DEFAULT_AMOUNT_TO_BET,
  language: "spanish",
  alerts: true,
  sportsAlerts: true,
  weeklyDigest: false,
  promotions: true,
} as const;

// Same as the User.timeZone default in the Prisma schema.
const DEFAULT_TIME_ZONE = "America/Mexico_City";

class FreeSubscriptionMissingError extends Error {
  constructor() {
    super("Free subscription not found; run the db seed (pnpm --filter @laneta/db db:seed)");
    this.name = "FreeSubscriptionMissingError";
  }
}

function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

async function freeSubscriptionId(db: PrismaClient): Promise<string> {
  const free = await db.subscription.findUnique({ where: { type: "free" }, select: { id: true } });
  if (!free) throw new FreeSubscriptionMissingError();
  return free.id;
}

export function findAuthUserByClerkId(
  clerkId: string,
  db: PrismaClient = prisma,
): Promise<AuthUser | null> {
  return db.user.findUnique({ where: { clerkId }, select: AUTH_USER_SELECT });
}

/**
 * Clerk user.created. Idempotent: if the user already exists (e.g. /me created it
 * first), nothing changes and `created` is false.
 */
export async function createUserFromClerk(
  input: ClerkUserInput,
  db: PrismaClient = prisma,
): Promise<{ user: AuthUser; created: boolean }> {
  const existing = await findAuthUserByClerkId(input.clerkId, db);
  if (existing) return { user: existing, created: false };

  const user = await db.user.create({
    data: {
      clerkId: input.clerkId,
      email: normalizeEmail(input.email),
      firstName: input.firstName,
      lastName: input.lastName,
      imageUrl: input.imageUrl,
      signupMethod: input.signupMethod,
      subscriptionId: await freeSubscriptionId(db),
      lastSignedInAt: input.lastSignedInAt ?? new Date(),
      onboardingCompleted: false,
      ...(input.referralCode && { referredBy: input.referralCode }),
      preferences: { create: DEFAULT_PREFERENCES },
    },
    select: AUTH_USER_SELECT,
  });
  return { user, created: true };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Clerk user.updated. Returns null when the user isn't in our database or is deleted.
 * If the new email already belongs to another row, the email is left unchanged
 * and the other fields are still synced, so Clerk doesn't retry forever.
 */
export async function updateUserFromClerk(
  input: ClerkUserUpdate,
  db: PrismaClient = prisma,
): Promise<AuthUser | null> {
  const data = {
    firstName: input.firstName,
    lastName: input.lastName,
    imageUrl: input.imageUrl,
    ...(input.lastSignedInAt && { lastSignedInAt: input.lastSignedInAt }),
  };
  // A deleted user keeps its row as history; Clerk changes to it are ignored.
  const where = { clerkId: input.clerkId, status: "ACTIVE" as const };

  let count: number;
  try {
    ({ count } = await db.user.updateMany({
      where,
      data: { ...data, ...(input.email && { email: normalizeEmail(input.email) }) },
    }));
  } catch (error) {
    // email is the only unique field written here.
    if (!input.email || !isUniqueViolation(error)) throw error;
    console.warn(`[users] email of Clerk user ${input.clerkId} is already used by another user; email not synced`);
    ({ count } = await db.user.updateMany({ where, data }));
  }
  return count === 0 ? null : findAuthUserByClerkId(input.clerkId, db);
}

/**
 * Clerk user.deleted: soft delete. In one transaction:
 * - the User row is kept for history with its core details (name, email, phone number,
 *   time zone, attribution), and gets status DELETED, deletedAt, and onboardingCompleted false;
 * - the user's comments are kept and marked removed (like a user removing their own
 *   comment), so other users' replies, likes and reports under them stay;
 * - every other row the user owns in other tables is deleted, and like/reply counters
 *   on other users' comments are recounted;
 * - a linked Telegram user is unlinked, not deleted.
 *
 * Kept on purpose: Tremendous orders (payout records; their link to the deleted
 * station claim is cleared by the database), audit logs, campaigns and segments the
 * user created as an admin, and other users' referredBy codes.
 *
 * Safe to repeat: the DELETED claim is the first write, so a second or simultaneous
 * delivery finds no ACTIVE row and changes nothing.
 *
 * Returns the user's id and email, or null if absent or already deleted.
 */
/** Who was deleted: enough to name them on the user_deleted analytics event. */
export interface DeletedUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  createdAt: Date;
}

export async function deleteUserByClerkId(
  clerkId: string,
  db: PrismaClient = prisma,
): Promise<DeletedUser | null> {
  return db.$transaction(async (tx) => {
    const [user] = await tx.user.updateManyAndReturn({
      where: { clerkId, status: "ACTIVE" },
      data: { status: "DELETED", deletedAt: new Date(), onboardingCompleted: false },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, createdAt: true },
    });
    if (!user) return null;
    const userId = user.id;

    // Other users' comments whose counters change: ones this user liked or replied to.
    const liked = await tx.commentLike.findMany({ where: { userId }, select: { commentId: true } });
    const repliedTo = await tx.comment.findMany({
      where: { userId, parentId: { not: null } },
      select: { parentId: true },
    });

    // The user's comments stay as removed: deleting them would also delete other users'
    // replies (and their likes and reports) under them.
    await tx.comment.updateMany({ where: { userId, status: { not: "removed" } }, data: { status: "removed" } });
    await tx.commentLike.deleteMany({ where: { userId } });
    await tx.commentReport.deleteMany({ where: { userId } });
    await tx.commentBan.deleteMany({ where: { userId } });

    await tx.userPreferences.deleteMany({ where: { userId } });
    await tx.emailLog.deleteMany({ where: { userId } });
    await tx.watchlistItem.deleteMany({ where: { userId } });
    await tx.pointTransaction.deleteMany({ where: { userId } });
    await tx.userPoints.deleteMany({ where: { userId } });
    await tx.userStation.deleteMany({ where: { userId } });
    await tx.referralCode.deleteMany({ where: { userId } });
    await tx.socialFollowClaim.deleteMany({ where: { userId } });
    await tx.userPostSubmission.deleteMany({ where: { userId } });
    await tx.telegramUser.updateMany({ where: { userId }, data: { userId: null } });

    // Same rules as laneta-server: likesCount = likes, repliesCount = replies that aren't removed.
    const touched = [...new Set([...liked.map((l) => l.commentId), ...repliedTo.map((r) => r.parentId as string)])];
    if (touched.length > 0) {
      await tx.$executeRaw`
        UPDATE "Comment" c SET
          "likesCount" = (SELECT count(*) FROM "CommentLike" l WHERE l."commentId" = c.id),
          "repliesCount" = (SELECT count(*) FROM "Comment" r WHERE r."parentId" = c.id AND r.status <> 'removed')
        WHERE c.id = ANY(${touched})`;
    }

    return user;
  });
}

/** The email belongs to a row whose Clerk account still exists, so it can't be linked to another one. */
export class EmailInUseError extends Error {
  constructor(readonly email: string) {
    super("Email already belongs to another account");
    this.name = "EmailInUseError";
  }
}

export interface LinkOptions {
  /**
   * Whether a Clerk user still exists. Core doesn't call Clerk itself; apps/api passes this in.
   * Linking by email is allowed only when the row's own Clerk account is gone: our stored
   * email can be out of date (a missed user.updated), so it isn't proof of ownership.
   */
  clerkUserExists: (clerkId: string) => Promise<boolean>;
}

/**
 * Used by Clerk user.created and by the /me fallback when that webhook hasn't arrived.
 * In order:
 * 1. A row with this Clerk id already exists → returned unchanged (safe to repeat).
 * 2. A row with the same email exists:
 *    - it is an admin or superadmin → EmailInUseError, nothing changes. A new Clerk
 *      account must never inherit a staff role (e.g. from an admin whose user.deleted failed);
 *    - its Clerk account no longer exists (e.g. a user.deleted that never reached us)
 *      → linked to this Clerk id, with onboarding reset (not completed, no phone number,
 *        default time zone);
 *    - its Clerk account still exists → EmailInUseError, nothing changes.
 * 3. Otherwise the user is created.
 */
export async function linkOrCreateUserFromClerk(
  input: ClerkUserInput,
  options: LinkOptions,
  db: PrismaClient = prisma,
): Promise<{ user: AuthUser; created: boolean }> {
  const sameClerkId = await findAuthUserByClerkId(input.clerkId, db);
  if (sameClerkId) return { user: sameClerkId, created: false };

  try {
    const email = normalizeEmail(input.email);
    // Email is unique only among ACTIVE users: a deleted row keeps its address and is never linked.
    const existing = await db.user.findFirst({
      where: { email, status: "ACTIVE" },
      select: { id: true, clerkId: true, role: true },
    });

    if (existing) {
      if (existing.role !== "user") throw new EmailInUseError(email);
      if (await options.clerkUserExists(existing.clerkId)) throw new EmailInUseError(email);
      const user = await db.user.update({
        where: { id: existing.id },
        data: {
          clerkId: input.clerkId,
          firstName: input.firstName,
          lastName: input.lastName,
          imageUrl: input.imageUrl,
          // A new Clerk account means a new person signing up: they go through onboarding
          // again instead of inheriting the old account's answers.
          onboardingCompleted: false,
          onboardingCompletedAt: null,
          phoneNumber: null,
          timeZone: DEFAULT_TIME_ZONE,
        },
        select: AUTH_USER_SELECT,
      });
      return { user, created: false };
    }

    return await createUserFromClerk({ ...input, email }, db);
  } catch (error) {
    // The webhook and /me can both get here at the same moment for the same user:
    // the slower one hits the unique constraint. Return the row the other one wrote.
    if (!isUniqueViolation(error)) throw error;
    const user = await findAuthUserByClerkId(input.clerkId, db);
    if (user) return { user, created: false };
    throw error;
  }
}

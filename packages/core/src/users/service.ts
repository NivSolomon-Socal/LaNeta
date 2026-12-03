import { Prisma, prisma, type PrismaClient } from "@laneta/db";
import { AUTH_USER_SELECT, type AuthUser } from "./select";
import type { ClerkUserInput, ClerkUserUpdate } from "./types";

// Defaults for a new user's preferences (same as laneta-server).
const DEFAULT_PREFERENCES = {
  language: "spanish",
  alerts: true,
  sportsAlerts: true,
  weeklyDigest: false,
  promotions: true,
} as const;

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
  // A deleted user keeps its row; Clerk changes to it are ignored.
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

/** Placeholder email for a deleted user, so the real address can sign up again. `.invalid` never resolves (RFC 2606). */
export function deletedUserEmail(userId: string): string {
  return `deleted+${userId}@deleted.invalid`;
}

/**
 * Clerk user.deleted. In one transaction:
 * - deletes every row the user owns in other tables;
 * - keeps the User row with status DELETED, deletedAt, and the real email moved
 *   to originalEmail (email gets a placeholder so the address can sign up again).
 *
 * Kept on purpose: audit logs and segments the user created as an admin,
 * Tremendous orders (payout records; their link to the deleted station claim is
 * cleared), and other users' referredBy codes. A linked Telegram user is unlinked,
 * not deleted.
 *
 * Returns the user's id and original email, or null if absent or already deleted.
 */
export async function deleteUserByClerkId(
  clerkId: string,
  db: PrismaClient = prisma,
): Promise<{ id: string; email: string } | null> {
  const user = await db.user.findUnique({ where: { clerkId }, select: { id: true, email: true, status: true } });
  if (!user || user.status === "DELETED") return null;
  const userId = user.id;

  await db.$transaction(async (tx) => {
    // Other users' comments whose counters change: ones this user liked or replied to.
    const liked = await tx.commentLike.findMany({ where: { userId }, select: { commentId: true } });
    const repliedTo = await tx.comment.findMany({
      where: { userId, parentId: { not: null } },
      select: { parentId: true },
    });

    // Comments: deleting the user's comments also deletes the replies under them.
    await tx.commentLike.deleteMany({ where: { userId } });
    await tx.commentReport.deleteMany({ where: { userId } });
    await tx.commentBan.deleteMany({ where: { userId } });
    await tx.comment.deleteMany({ where: { userId } });

    await tx.emailLog.deleteMany({ where: { userId } });
    await tx.watchlistItem.deleteMany({ where: { userId } });
    await tx.pointTransaction.deleteMany({ where: { userId } });
    await tx.userPoints.deleteMany({ where: { userId } });
    await tx.userStation.deleteMany({ where: { userId } });
    await tx.referralCode.deleteMany({ where: { userId } });
    await tx.socialFollowClaim.deleteMany({ where: { userId } });
    await tx.userPostSubmission.deleteMany({ where: { userId } });
    await tx.userPreferences.deleteMany({ where: { userId } });
    await tx.telegramUser.updateMany({ where: { userId }, data: { userId: null } });

    // Recount like and reply counters on the surviving comments, with laneta-server's
    // rules: likesCount = likes, repliesCount = replies that aren't removed.
    const touched = [...new Set([...liked.map((l) => l.commentId), ...repliedTo.map((r) => r.parentId as string)])];
    if (touched.length > 0) {
      await tx.$executeRaw`
        UPDATE "Comment" c SET
          "likesCount" = (SELECT count(*) FROM "CommentLike" l WHERE l."commentId" = c.id),
          "repliesCount" = (SELECT count(*) FROM "Comment" r WHERE r."parentId" = c.id AND r.status <> 'removed')
        WHERE c.id = ANY(${touched})`;
    }

    await tx.user.update({
      where: { id: userId },
      data: {
        status: "DELETED",
        deletedAt: new Date(),
        originalEmail: user.email,
        email: deletedUserEmail(userId),
      },
    });
  });

  return { id: userId, email: user.email };
}

/**
 * Used by Clerk user.created and by the /me fallback when that webhook hasn't arrived.
 * In order:
 * 1. A row with this Clerk id already exists → returned unchanged (safe to repeat).
 * 2. A row with the same email exists (e.g. an earlier Clerk account whose
 *    user.deleted webhook never reached us) → linked to this Clerk id.
 * 3. Otherwise the user is created.
 */
export async function linkOrCreateUserFromClerk(
  input: ClerkUserInput,
  db: PrismaClient = prisma,
): Promise<{ user: AuthUser; created: boolean }> {
  const sameClerkId = await findAuthUserByClerkId(input.clerkId, db);
  if (sameClerkId) return { user: sameClerkId, created: false };

  try {
    const email = normalizeEmail(input.email);
    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });

    if (existing) {
      const user = await db.user.update({
        where: { id: existing.id },
        data: {
          clerkId: input.clerkId,
          firstName: input.firstName,
          lastName: input.lastName,
          imageUrl: input.imageUrl,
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

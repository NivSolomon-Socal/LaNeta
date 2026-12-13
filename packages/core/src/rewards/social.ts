import {
  Prisma,
  prisma,
  type PostSubmissionStatus,
  type PrismaClient,
  type SocialFollowClaim,
  type SocialFollowStatus,
  type SocialPlatform,
  type UserPostSubmission,
} from "@laneta/db";
import type { PostSubmissionUrls } from "./validation";

// Social follows and post submissions are saved as pending requests; an admin
// verifies or approves them later (admin rewards, not ported yet), and that
// is when points are awarded. Nothing here writes points.

export type SocialFollowResult =
  | { status: "created"; claim: SocialFollowClaim }
  | { status: "already_claimed"; claimStatus: SocialFollowStatus };

/**
 * One claim per user and platform. Changed: two requests at the same moment
 * both get an answer (one created, one already_claimed); laneta-server
 * answered 500 to the loser of the unique index.
 */
export async function claimSocialFollow(
  userId: string,
  platform: SocialPlatform,
  username: string,
  db: PrismaClient = prisma,
): Promise<SocialFollowResult> {
  const where = { userId_platform: { userId, platform } };
  const existing = await db.socialFollowClaim.findUnique({ where, select: { status: true } });
  if (existing) return { status: "already_claimed", claimStatus: existing.status };

  try {
    return { status: "created", claim: await db.socialFollowClaim.create({ data: { userId, platform, username } }) };
  } catch (error) {
    // (userId, platform) is the table's only unique index besides the id.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const winner = await db.socialFollowClaim.findUnique({ where, select: { status: true } });
    if (!winner) throw error;
    return { status: "already_claimed", claimStatus: winner.status };
  }
}

/** The user's most recent post submission, or null. */
export async function getLatestPostSubmission(userId: string, db: PrismaClient = prisma): Promise<UserPostSubmission | null> {
  return db.userPostSubmission.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
}

export type PostSubmissionResult =
  | { status: "created"; submission: UserPostSubmission }
  | { status: "exists"; existingStatus: Exclude<PostSubmissionStatus, "rejected">; submission: UserPostSubmission };

/**
 * Creates a pending submission unless the user already has one pending or
 * approved (a rejected one may be followed by a new one). Changed: the check
 * and the insert run under a per-user lock, so two requests at the same
 * moment can't both create one (laneta-server could).
 */
export async function submitPost(userId: string, urls: PostSubmissionUrls, db: PrismaClient = prisma): Promise<PostSubmissionResult> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`post-submission:${userId}`}, 0))`;
    const existing = await tx.userPostSubmission.findFirst({
      where: { userId, status: { in: ["pending", "approved"] } },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return { status: "exists", existingStatus: existing.status as "pending" | "approved", submission: existing };
    }
    return { status: "created", submission: await tx.userPostSubmission.create({ data: { userId, ...urls } }) };
  });
}

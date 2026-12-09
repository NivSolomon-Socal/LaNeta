import { randomBytes } from "node:crypto";
import { Prisma, prisma, type PrismaClient } from "@laneta/db";
import { awardPointsInTx } from "./points";

/** 8 uppercase hex characters, as in laneta-server. */
function generateCode(): string {
  return randomBytes(4).toString("hex").toUpperCase();
}

/** Codes are stored uppercase; lookups ignore case and surrounding spaces. */
export function normalizeReferralCode(code: string): string {
  return code.trim().toUpperCase();
}

const MAX_CODE_ATTEMPTS = 5;

/** The user's referral code, created on first use. */
export async function getOrCreateReferralCode(userId: string, db: PrismaClient = prisma): Promise<string> {
  const existing = await db.referralCode.findUnique({ where: { userId }, select: { code: true } });
  if (existing) return existing.code;

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    try {
      const created = await db.referralCode.create({ data: { userId, code: generateCode() }, select: { code: true } });
      return created.code;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      // Either a parallel request created this user's code, or the random code was taken: retry.
      const raced = await db.referralCode.findUnique({ where: { userId }, select: { code: true } });
      if (raced) return raced.code;
    }
  }
  throw new Error("Failed to generate unique referral code");
}

/** The user's code, how many signups applied it, and the points referrals earned them. */
export async function getReferralStats(userId: string, db: PrismaClient = prisma) {
  const code = await getOrCreateReferralCode(userId, db);
  const [referral, earned] = await Promise.all([
    db.referralCode.findUniqueOrThrow({ where: { userId }, select: { signupCount: true } }),
    db.pointTransaction.aggregate({
      where: { userId, type: "earned", task: { type: "referral" } },
      _sum: { points: true },
    }),
  ]);
  return { code, signupCount: referral.signupCount, pointsEarned: earned._sum.points ?? new Prisma.Decimal(0) };
}

export type ApplyReferralResult =
  | { status: "processed"; pointsAwarded: boolean }
  | { status: "already_processed" }
  // Signup stored another user's real code in referredBy, and this is a different one.
  | { status: "mismatch" }
  // Unknown code, the user's own code, or the user is no longer active.
  | { status: "invalid" };

/**
 * A new user applies a referral code, once. In one transaction:
 * marks User.referralAppliedAt and sets referredBy to the code, adds one to
 * the code's signupCount, and awards the referrer through the points writer
 * (only while the referral task is active; the seed ships it inactive).
 *
 * A code that differs from the referredBy stored at signup (Clerk metadata) is
 * refused as "mismatch", but only when that stored value is another user's real
 * code: a typo or junk there (the browser writes that metadata) doesn't block
 * the user, and the applied code replaces it.
 *
 * Changes from laneta-server: the referral is recorded even when no points are
 * awarded (it was lost, and the user saw "Invalid or self-referral code");
 * signupCount counts each new user once (it went up on every retry); codes
 * match case-insensitively.
 */
export async function applyReferral(newUserId: string, rawCode: string, db: PrismaClient = prisma): Promise<ApplyReferralResult> {
  const code = normalizeReferralCode(rawCode);
  const dedupKey = `referral:${newUserId}`;

  return db.$transaction(async (tx): Promise<ApplyReferralResult> => {
    const user = await tx.user.findFirst({
      where: { id: newUserId, status: "ACTIVE" },
      select: { referralAppliedAt: true, referredBy: true },
    });
    if (!user) return { status: "invalid" };
    // A referral laneta-server already awarded has its transaction but no referralAppliedAt.
    if (user.referralAppliedAt || (await tx.pointTransaction.findUnique({ where: { dedupKey }, select: { id: true } }))) {
      return { status: "already_processed" };
    }

    const referral = await tx.referralCode.findUnique({ where: { code }, select: { userId: true } });
    if (!referral || referral.userId === newUserId) return { status: "invalid" };

    const signupCode = user.referredBy ? normalizeReferralCode(user.referredBy) : "";
    if (signupCode && signupCode !== code) {
      const stored = await tx.referralCode.findUnique({ where: { code: signupCode }, select: { userId: true } });
      if (stored && stored.userId !== newUserId) return { status: "mismatch" };
    }

    // The conditional update locks the user row: a parallel request waits here, then matches nothing.
    const { count } = await tx.user.updateMany({
      where: { id: newUserId, referralAppliedAt: null },
      data: { referralAppliedAt: new Date(), referredBy: code },
    });
    if (count === 0) return { status: "already_processed" };

    await tx.referralCode.update({ where: { code }, data: { signupCount: { increment: 1 } } });
    const award = await awardPointsInTx(tx, {
      userId: referral.userId,
      taskType: "referral",
      dedupKey,
      metadata: { referredUserId: newUserId, code },
      description: "Referral signup",
    });
    return { status: "processed", pointsAwarded: award !== null };
  });
}

export type SignupReferralResult = ApplyReferralResult | { status: "no_code" };

/**
 * Applies the referral code saved at signup (User.referredBy, from Clerk's
 * unsafeMetadata.referralCode), as laneta-server's Clerk webhook did. Safe to
 * call on every delivery: "no_code" when there is no code, already_processed
 * once it was applied (here or by POST /apply-referral). Database errors are
 * thrown, so the webhook can answer 500 and be retried (laneta-server lost them).
 */
export async function applySignupReferral(userId: string, db: PrismaClient = prisma): Promise<SignupReferralResult> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { referredBy: true, referralAppliedAt: true } });
  if (!user?.referredBy?.trim()) return { status: "no_code" };
  if (user.referralAppliedAt) return { status: "already_processed" };
  return applyReferral(userId, user.referredBy, db);
}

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

/** A code can be applied only this long after the account was created (sign-up in Clerk). */
export const REFERRAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** At most this many referral payouts per referrer in any 24 hours; later referees are recorded, not paid. */
export const REFERRAL_DAILY_CAP = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether an account created at `accountCreatedAt` may still apply a referral code: a referral
 * means the code brought a new user, so an established account can't apply one (it would pay
 * the referrer for nothing). The 7 days leave room for a code applied after sign-up (typed
 * late, or held by the client while the rewards API was down).
 */
export function referralWindowOpen(accountCreatedAt: Date | number, now: Date = new Date()): boolean {
  const created = typeof accountCreatedAt === "number" ? accountCreatedAt : accountCreatedAt.getTime();
  return now.getTime() - created <= REFERRAL_WINDOW_MS;
}

export type ApplyReferralResult =
  | { status: "processed"; pointsAwarded: boolean }
  | { status: "already_processed" }
  // The account is older than REFERRAL_WINDOW_MS (only checked when the caller passes accountCreatedAt).
  | { status: "expired" }
  // Signup stored another user's real code in referredBy, and this is a different one.
  | { status: "mismatch" }
  // Unknown code, the user's own code, or the user is no longer active.
  | { status: "invalid" };

/**
 * Pays the referrer for a referee who applied a referral code and completed
 * onboarding, once (dedup key "referral:<refereeId>"). Does nothing unless the
 * referee is ACTIVE, onboarded, applied a code (referredBy holds the applied
 * code, see applyReferral) and the code is another user's. Returns whether
 * points were awarded (false: not yet eligible, already paid, not referred, or
 * the referral task is inactive). Runs in the caller's transaction, so
 * completeOnboarding commits the payout with the onboarding itself.
 */
export async function awardReferrerInTx(tx: Prisma.TransactionClient, refereeId: string): Promise<boolean> {
  const referee = await tx.user.findFirst({
    where: { id: refereeId, status: "ACTIVE", onboardingCompleted: true, referralAppliedAt: { not: null } },
    select: { referredBy: true },
  });
  if (!referee?.referredBy) return false;

  const code = normalizeReferralCode(referee.referredBy);
  const referral = await tx.referralCode.findUnique({ where: { code }, select: { userId: true } });
  if (!referral || referral.userId === refereeId) return false;

  // Daily cap per referrer. The lock (released at commit) makes parallel payouts to the same
  // referrer count one after another, so the cap can't be passed by a burst.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`referral-cap:${referral.userId}`}::text))`;
  const paidToday = await tx.pointTransaction.count({
    where: { userId: referral.userId, type: "earned", task: { type: "referral" }, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
  });
  if (paidToday >= REFERRAL_DAILY_CAP) {
    console.warn(`[referrals] referrer ${referral.userId} reached ${REFERRAL_DAILY_CAP} payouts in 24h; referee ${refereeId} recorded, not paid`);
    return false;
  }

  const award = await awardPointsInTx(tx, {
    userId: referral.userId,
    taskType: "referral",
    dedupKey: `referral:${refereeId}`,
    metadata: { referredUserId: refereeId, code, trigger: "onboarding" },
    description: "Referral onboarding",
  });
  return award !== null;
}

/** awardReferrerInTx in its own transaction: the repair call for a user whose onboarding is already complete (safe to repeat). */
export async function payReferrerForOnboarding(refereeId: string, db: PrismaClient = prisma): Promise<boolean> {
  return db.$transaction((tx) => awardReferrerInTx(tx, refereeId));
}

/**
 * A user applies a referral code, once, at any time. In one transaction:
 * marks User.referralAppliedAt, sets referredBy to the code and adds one to the
 * code's signupCount. The referrer is awarded (through the points writer, only
 * while the referral task is active; the seed ships it inactive) once the user
 * has completed onboarding: right here when they already have, otherwise from
 * completeOnboarding.
 *
 * A code that differs from the referredBy stored at signup (Clerk metadata) is
 * refused as "mismatch", but only when that stored value is another user's real
 * code: a typo or junk there (the browser writes that metadata) doesn't block
 * the user, and the applied code replaces it. referredBy always ends up as the
 * code the referrer is paid through.
 *
 * Changes from laneta-server: the referral is recorded even when no points are
 * awarded (it was lost, and the user saw "Invalid or self-referral code");
 * signupCount counts each new user once (it went up on every retry); codes
 * match case-insensitively; the referrer is paid when the referee completes
 * onboarding, not on the application.
 *
 * With `accountCreatedAt` (POST /apply-referral passes Clerk's sign-up time), an account older
 * than REFERRAL_WINDOW_MS (7 days) gets "expired" and nothing is recorded; a code already applied
 * still answers "already_processed". Without it there is no limit: the signup path
 * (applySignupReferral) only runs when the account row is created.
 * The referrer is paid at most REFERRAL_DAILY_CAP (20) times in 24 hours (awardReferrerInTx).
 */
export async function applyReferral(
  newUserId: string,
  rawCode: string,
  db: PrismaClient = prisma,
  options: { accountCreatedAt?: Date | number; now?: Date } = {},
): Promise<ApplyReferralResult> {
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
    if (options.accountCreatedAt !== undefined && !referralWindowOpen(options.accountCreatedAt, options.now)) {
      return { status: "expired" };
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

    // The referee may have finished onboarding before the code was applied: pay now.
    const paid = await awardReferrerInTx(tx, newUserId);
    return { status: "processed", pointsAwarded: paid };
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

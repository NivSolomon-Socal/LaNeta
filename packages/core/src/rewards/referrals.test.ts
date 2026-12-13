import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { completeOnboarding } from "../onboarding/service";
import { applyReferral, applySignupReferral, getOrCreateReferralCode, getReferralStats, payReferrerForOnboarding } from "./referrals";
import { creditGeniusConversion } from "./genius";
import { toPoints } from "./format";
import { cleanupUsers, db, newUser, taskId } from "./test-utils";

/** Runs fn with the (seeded inactive) referral task switched on, then restores it. */
async function withReferralTaskActive<T>(fn: () => Promise<T>): Promise<T> {
  await db.rewardTask.update({ where: { type: "referral" }, data: { isActive: true } });
  try {
    return await fn();
  } finally {
    await db.rewardTask.update({ where: { type: "referral" }, data: { isActive: false } });
  }
}

const onboardingInput = { phoneNumber: "+525512345678", amountToBet: 100, timeToSpendMinutes: 60, alerts: false };

async function finishOnboarding(userId: string) {
  return completeOnboarding(userId, onboardingInput, db);
}

async function referredUser(code: string) {
  const user = await newUser();
  expect(await applyReferral(user.id, code, db)).toMatchObject({ status: "processed" });
  return user;
}

async function referrerPoints(referrerId: string): Promise<string[]> {
  const txs = await db.pointTransaction.findMany({ where: { userId: referrerId, task: { type: "referral" } } });
  return txs.map((t) => t.points.toString());
}

afterEach(cleanupUsers);
afterAll(() => db.$disconnect());

describe("getOrCreateReferralCode", () => {
  it("creates an 8-character uppercase hex code once", async () => {
    const user = await newUser();
    const code = await getOrCreateReferralCode(user.id, db);
    expect(code).toMatch(/^[0-9A-F]{8}$/);
    expect(await getOrCreateReferralCode(user.id, db)).toBe(code);
  });

  it("parallel first calls return the same code", async () => {
    const user = await newUser();
    const codes = await Promise.all(Array.from({ length: 5 }, () => getOrCreateReferralCode(user.id, db)));
    expect(new Set(codes).size).toBe(1);
  });
});

describe("getReferralStats", () => {
  it("reports the code, signups and referral points earned", async () => {
    const referrer = await newUser();
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.referralCode.update({ where: { code }, data: { signupCount: 2 } });
    await db.pointTransaction.create({ data: { userId: referrer.id, taskId: await taskId("referral"), type: "earned", points: "1.5" } });

    const stats = await getReferralStats(referrer.id, db);
    expect({ ...stats, pointsEarned: toPoints(stats.pointsEarned) }).toEqual({ code, signupCount: 2, pointsEarned: 1.5 });
  });
});

describe("applyReferral", () => {
  it("records the referral once: referralAppliedAt, referredBy, signupCount (no points while the task is inactive)", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);

    expect(await applyReferral(newcomer.id, ` ${code.toLowerCase()} `, db)).toEqual({ status: "processed", pointsAwarded: false });

    const user = await db.user.findUniqueOrThrow({ where: { id: newcomer.id } });
    expect(user.referralAppliedAt).toBeInstanceOf(Date);
    expect(user.referredBy).toBe(code);
    expect((await db.referralCode.findUniqueOrThrow({ where: { code } })).signupCount).toBe(1);
  });

  it("a second apply, with the same or another code, is already processed and counts nothing", async () => {
    const [a, b, newcomer] = [await newUser(), await newUser(), await newUser()];
    const [codeA, codeB] = [await getOrCreateReferralCode(a.id, db), await getOrCreateReferralCode(b.id, db)];
    await applyReferral(newcomer.id, codeA, db);

    expect(await applyReferral(newcomer.id, codeA, db)).toEqual({ status: "already_processed" });
    expect(await applyReferral(newcomer.id, codeB, db)).toEqual({ status: "already_processed" });
    expect((await db.referralCode.findUniqueOrThrow({ where: { code: codeA } })).signupCount).toBe(1);
    expect((await db.referralCode.findUniqueOrThrow({ where: { code: codeB } })).signupCount).toBe(0);
  });

  it("works when signup already stored the code in referredBy (Clerk metadata)", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: code } });

    expect(await applyReferral(newcomer.id, code, db)).toMatchObject({ status: "processed" });
  });

  it("rejects a code that differs from another user's real code stored at signup, and records nothing", async () => {
    const [a, b, newcomer] = [await newUser(), await newUser(), await newUser()];
    const [codeA, codeB] = [await getOrCreateReferralCode(a.id, db), await getOrCreateReferralCode(b.id, db)];
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: codeA } });

    expect(await applyReferral(newcomer.id, codeB, db)).toEqual({ status: "mismatch" });

    const user = await db.user.findUniqueOrThrow({ where: { id: newcomer.id } });
    expect(user.referralAppliedAt).toBeNull();
    expect(user.referredBy).toBe(codeA);
    expect((await db.referralCode.findUniqueOrThrow({ where: { code: codeB } })).signupCount).toBe(0);
    // The signup code itself still works.
    expect(await applyReferral(newcomer.id, codeA, db)).toMatchObject({ status: "processed" });
  });

  it("compares the stored signup code ignoring case and spaces", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: ` ${code.toLowerCase()} ` } });

    expect(await applyReferral(newcomer.id, code, db)).toMatchObject({ status: "processed" });
    expect((await db.user.findUniqueOrThrow({ where: { id: newcomer.id } })).referredBy).toBe(code);
  });

  it.each([
    ["a code that doesn't exist", () => Promise.resolve("TYPO0000")],
    ["the user's own code", (userId: string) => getOrCreateReferralCode(userId, db)],
  ])("doesn't enforce a stored signup code that is %s: the referral is recorded and the applied code replaces it", async (_label, stored) => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    const storedValue = await stored(newcomer.id);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: storedValue } });

    expect(await applyReferral(newcomer.id, code, db)).toMatchObject({ status: "processed" });
    const user = await db.user.findUniqueOrThrow({ where: { id: newcomer.id } });
    expect(user.referralAppliedAt).toBeInstanceOf(Date);
    expect(user.referredBy).toBe(code);
    expect((await db.referralCode.findUniqueOrThrow({ where: { code } })).signupCount).toBe(1);
  });

  it("accepts a code from an account of any age, and pays nothing while onboarding is not complete", async () => {
    const [referrer, oldUser] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: oldUser.id }, data: { createdAt: new Date(Date.now() - 400 * 24 * 3600_000) } });

    await withReferralTaskActive(async () => {
      expect(await applyReferral(oldUser.id, code, db)).toEqual({ status: "processed", pointsAwarded: false });
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: oldUser.id } })).referralAppliedAt).toBeInstanceOf(Date);
    expect(await referrerPoints(referrer.id)).toEqual([]);
  });

  it("pays the referrer once, when the referee completes onboarding, in the same transaction", async () => {
    const referrer = await newUser();
    const code = await getOrCreateReferralCode(referrer.id, db);
    const user = await referredUser(code);

    await withReferralTaskActive(async () => {
      expect((await finishOnboarding(user.id)).status).toBe("completed");
      // A second completion and the repair call pay nothing more.
      expect((await finishOnboarding(user.id)).status).toBe("already_completed");
      expect(await payReferrerForOnboarding(user.id, db)).toBe(false);
    });

    expect(await referrerPoints(referrer.id)).toEqual(["1"]);
    const tx = await db.pointTransaction.findUniqueOrThrow({ where: { dedupKey: `referral:${user.id}` } });
    expect(tx).toMatchObject({ userId: referrer.id, description: "Referral onboarding", metadata: { referredUserId: user.id, code, trigger: "onboarding" } });
  });

  it("pays at apply time when the referee already completed onboarding", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await finishOnboarding(newcomer.id);

    await withReferralTaskActive(async () => {
      expect(await applyReferral(newcomer.id, code, db)).toEqual({ status: "processed", pointsAwarded: true });
    });
    expect(await referrerPoints(referrer.id)).toEqual(["1"]);
  });

  it("pays the code saved at signup (applied by the webhook) when onboarding completes", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: code } });

    await withReferralTaskActive(async () => {
      expect(await applySignupReferral(newcomer.id, db)).toEqual({ status: "processed", pointsAwarded: false });
      await finishOnboarding(newcomer.id);
    });
    expect(await referrerPoints(referrer.id)).toEqual(["1"]);
  });

  it("onboarding without a referral pays nobody, and the Genius postbacks pay no referrer", async () => {
    const [referrer, plain] = [await newUser(), await newUser()];
    const referred = await referredUser(await getOrCreateReferralCode(referrer.id, db));
    const clickId = `click_${randomUUID()}`;
    await db.user.update({ where: { id: referred.id }, data: { clickId } });

    await withReferralTaskActive(async () => {
      expect((await finishOnboarding(plain.id)).status).toBe("completed");
      await creditGeniusConversion(clickId, "caliente_signup", db);
      await creditGeniusConversion(clickId, "caliente_fd", db);
    });
    expect(await referrerPoints(referrer.id)).toEqual([]);
  });

  it("while the referral task is inactive onboarding completes, the link is kept and nothing is paid", async () => {
    const referrer = await newUser();
    const user = await referredUser(await getOrCreateReferralCode(referrer.id, db));

    expect((await finishOnboarding(user.id)).status).toBe("completed");
    expect(await referrerPoints(referrer.id)).toEqual([]);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).referralAppliedAt).toBeInstanceOf(Date);
  });

  it("a referral laneta-server already paid is not paid again when onboarding completes", async () => {
    const referrer = await newUser();
    const user = await referredUser(await getOrCreateReferralCode(referrer.id, db));
    await db.pointTransaction.create({
      data: { userId: referrer.id, taskId: await taskId("referral"), type: "earned", points: "1", dedupKey: `referral:${user.id}` },
    });

    await withReferralTaskActive(() => finishOnboarding(user.id));
    expect(await referrerPoints(referrer.id)).toEqual(["1"]);
  });

  it("an apply racing onboarding pays the referrer exactly once", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);

    await withReferralTaskActive(async () => {
      await Promise.all([applyReferral(newcomer.id, code, db), finishOnboarding(newcomer.id)]);
      // Whichever ran first, the repair call settles a payout that lost the race.
      await payReferrerForOnboarding(newcomer.id, db);
    });
    expect(await referrerPoints(referrer.id)).toEqual(["1"]);
  });

  it("treats a referral laneta-server already awarded as processed", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.pointTransaction.create({
      data: { userId: referrer.id, taskId: await taskId("referral"), type: "earned", points: "1", dedupKey: `referral:${newcomer.id}` },
    });

    expect(await applyReferral(newcomer.id, code, db)).toEqual({ status: "already_processed" });
  });

  it("rejects an unknown code and the user's own code", async () => {
    const user = await newUser();
    const own = await getOrCreateReferralCode(user.id, db);
    expect(await applyReferral(user.id, "NOPE0000", db)).toEqual({ status: "invalid" });
    expect(await applyReferral(user.id, own, db)).toEqual({ status: "invalid" });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).referralAppliedAt).toBeNull();
  });

  it("parallel applies count once", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);

    const results = await Promise.all(Array.from({ length: 5 }, () => applyReferral(newcomer.id, code, db)));

    expect(results.filter((r) => r.status === "processed")).toHaveLength(1);
    expect((await db.referralCode.findUniqueOrThrow({ where: { code } })).signupCount).toBe(1);
  });
});

describe("applySignupReferral", () => {
  it("no_code when signup saved none", async () => {
    const user = await newUser();
    expect(await applySignupReferral(user.id, db)).toEqual({ status: "no_code" });
  });

  it("applies the saved code once: referralAppliedAt and signupCount", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: code.toLowerCase() } });

    expect(await applySignupReferral(newcomer.id, db)).toEqual({ status: "processed", pointsAwarded: false });
    expect(await applySignupReferral(newcomer.id, db)).toEqual({ status: "already_processed" });
    // POST /apply-referral afterwards changes nothing either.
    expect(await applyReferral(newcomer.id, code, db)).toEqual({ status: "already_processed" });

    expect((await db.user.findUniqueOrThrow({ where: { id: newcomer.id } })).referralAppliedAt).not.toBeNull();
    expect((await db.referralCode.findUniqueOrThrow({ where: { code } })).signupCount).toBe(1);
  });

  it("an unknown code or the user's own code is invalid, and nothing is recorded", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { referredBy: "NOPE1234" } });
    expect(await applySignupReferral(user.id, db)).toEqual({ status: "invalid" });

    const own = await getOrCreateReferralCode(user.id, db);
    await db.user.update({ where: { id: user.id }, data: { referredBy: own } });
    expect(await applySignupReferral(user.id, db)).toEqual({ status: "invalid" });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).referralAppliedAt).toBeNull();
  });

  it("parallel calls count the signup once", async () => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: code } });

    const results = await Promise.all(Array.from({ length: 5 }, () => applySignupReferral(newcomer.id, db)));
    expect(results.filter((r) => r.status === "processed")).toHaveLength(1);
    expect((await db.referralCode.findUniqueOrThrow({ where: { code } })).signupCount).toBe(1);
  });
});

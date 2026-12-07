import { afterAll, afterEach, describe, expect, it } from "vitest";
import { applyReferral, getOrCreateReferralCode, getReferralStats } from "./referrals";
import { toPoints } from "./format";
import { cleanupUsers, db, newUser, taskId } from "./test-utils";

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

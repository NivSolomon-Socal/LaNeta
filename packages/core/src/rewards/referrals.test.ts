import { afterAll, afterEach, describe, expect, it } from "vitest";
import { applyReferral, applySignupReferral, getOrCreateReferralCode, getReferralStats } from "./referrals";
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
  ])("doesn't enforce a stored signup code that is %s: the applied code replaces it", async (_label, stored) => {
    const [referrer, newcomer] = [await newUser(), await newUser()];
    const code = await getOrCreateReferralCode(referrer.id, db);
    await db.user.update({ where: { id: newcomer.id }, data: { referredBy: await stored(newcomer.id) } });

    expect(await applyReferral(newcomer.id, code, db)).toMatchObject({ status: "processed" });
    expect((await db.user.findUniqueOrThrow({ where: { id: newcomer.id } })).referredBy).toBe(code);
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

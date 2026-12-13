import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { POST } = await import("./route");

const validBody = {
  phoneNumber: "+52 1 55 1234 5678",
  amountToBet: 300,
  timeToSpendMinutes: 90,
  alerts: true,
  timeZone: "America/Cancun",
  existingAccounts: ["caliente"],
  emailPreferences: { promotions: false },
};

function post(body: unknown, auth = "Bearer valid"): Request {
  return new Request("http://localhost/api/user/onboarding", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
function signInAs(clerkId: string) {
  verifyToken.mockResolvedValue({ sub: clerkId });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("POST /api/user/onboarding", () => {
  it("401 without a token", async () => {
    const res = await POST(
      new Request("http://localhost/api/user/onboarding", { method: "POST", body: "{}" }),
      routeCtx,
    );
    expect(res.status).toBe(401);
  });

  it("404 when the signed-in user isn't in the database (laneta-server behaviour)", async () => {
    signInAs(newClerkId());
    const res = await POST(post(validBody), routeCtx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "User not found" });
  });

  it("200: saves everything, normalizes the phone, returns the user", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await POST(post(validBody), routeCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      message: "Onboarding completed successfully",
      user: {
        id: user.id,
        onboardingCompleted: true,
        phoneNumber: "+525512345678",
        timeZone: "America/Cancun",
        amountToBet: 300,
        timeToSpendMinutes: 90,
        alerts: true,
        existingAccounts: ["caliente"],
        emailPreferences: { promotions: false },
      },
    });

    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.phoneNumber).toBe("+525512345678");
    expect(row.onboardingCompletedAt).toBeInstanceOf(Date);
  });

  it("200 without amountToBet: stores and returns the default (100)", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const { amountToBet: _omitted, ...body } = validBody;
    const res = await POST(post(body), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user.amountToBet).toBe(100);
    const prefs = await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
    expect(prefs.amountToBet).toBe(100);
  });

  it("200 with an unusable browser time zone ('Etc/Unknown'): keeps the default", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await POST(post({ ...validBody, timeZone: "Etc/Unknown" }), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user.timeZone).toBe("America/Mexico_City");
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).onboardingCompleted).toBe(true);
  });

  it("400 'Onboarding already completed' on a second submission", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    await POST(post(validBody), routeCtx);
    const res = await POST(post({ ...validBody, phoneNumber: "+1 415 555 2671" }), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Onboarding already completed" });

    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.phoneNumber).toBe("+525512345678");
  });

  it("400 with details when the phone number is missing or invalid", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const { phoneNumber: _omit, ...withoutPhone } = validBody;

    const missing = await POST(post(withoutPhone), routeCtx);
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({
      success: false,
      error: "Validation failed",
      details: ["phoneNumber is required"],
    });

    const invalid = await POST(post({ ...validBody, phoneNumber: "12345" }), routeCtx);
    expect((await invalid.json()).details).toEqual(["phoneNumber must be a valid phone number"]);

    // Nothing was saved.
    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ onboardingCompleted: false, phoneNumber: null });
  });

  it("200 for a non-Mexican number typed locally with phoneCountry", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await POST(post({ ...validBody, phoneNumber: "612 34 56 78", phoneCountry: "ES" }), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user.phoneNumber).toBe("+34612345678");
    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.phoneNumber).toBe("+34612345678");
  });

  it("400 for an unknown phoneCountry", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await POST(post({ ...validBody, phoneNumber: "612 34 56 78", phoneCountry: "XX" }), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: "Validation failed",
      details: ["phoneCountry must be a valid country code (e.g. MX, US, ES)"],
    });
  });

  it("400 when the body isn't JSON", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await POST(post("{not json"), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Request body must be JSON" });
  });

  it("400 (not 500) for decimal minutes, which the Int column can't store", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await POST(post({ ...validBody, timeToSpendMinutes: 90.5 }), routeCtx);
    expect(res.status).toBe(400);
    expect((await res.json()).details).toEqual(["timeToSpendMinutes must be a whole number of minutes"]);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).onboardingCompleted).toBe(false);
  });

  it("400 when the body is a JSON array", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await POST(post([validBody]), routeCtx);
    expect(await res.json()).toEqual({
      success: false,
      error: "Validation failed",
      details: ["Request body must be a JSON object"],
    });
  });

  it("403 for a banned user", async () => {
    const user = await createTestUser({ isBanned: true });
    signInAs(user.clerkId);
    expect((await POST(post(validBody), routeCtx)).status).toBe(403);
  });

  it("only one of several simultaneous submissions succeeds", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const statuses = (await Promise.all(Array.from({ length: 5 }, () => POST(post(validBody), routeCtx)))).map(
      (r) => r.status,
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 400)).toHaveLength(4);
  });

  it("pays the referrer of a user who applied a referral code, once, and the response is unchanged", async () => {
    const referrer = await createTestUser();
    const user = await createTestUser();
    const code = randomBytes(4).toString("hex").toUpperCase();
    await testDb.referralCode.create({ data: { userId: referrer.id, code } });
    await testDb.user.update({ where: { id: user.id }, data: { referredBy: code, referralAppliedAt: new Date() } });
    const paid = () => testDb.pointTransaction.count({ where: { userId: referrer.id, task: { type: "referral" } } });

    await testDb.rewardTask.update({ where: { type: "referral" }, data: { isActive: true } });
    try {
      signInAs(user.clerkId);
      const res = await POST(post(validBody), routeCtx);
      expect(res.status).toBe(200);
      expect(await paid()).toBe(1);

      // A retry answers 400 and pays nothing more.
      expect((await POST(post(validBody), routeCtx)).status).toBe(400);
      expect(await paid()).toBe(1);
    } finally {
      await testDb.rewardTask.update({ where: { type: "referral" }, data: { isActive: false } });
    }
  });
});

import { randomBytes, randomUUID } from "node:crypto";
import { Webhook } from "svix";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, testDb } from "@/test/helpers";
import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { outbox, setEmailEnv } from "@/test/email";
import { referralControls } from "@/test/referral";

// Real signup-email logic; the fake sender stands in for Resend.
vi.mock("@laneta/core/email", async (importOriginal) =>
  (await import("@/test/email")).withFakeSender(await importOriginal()));

// Clerk's getUser. Default: the account is gone (404).
// - alive: the account exists (user.created's check on an old account with the same email).
// - users: its current data, which user.updated syncs.
// - down: Clerk can't be reached (every call answers 503).
// - failNext: the next n calls answer 503, then Clerk is back.
// - calls: how many times getUser was called.
const clerkAccounts = vi.hoisted(() => ({
  alive: new Set<string>(),
  users: new Map<string, Record<string, unknown>>(),
  down: false,
  failNext: 0,
  calls: 0,
}));
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  createClerkClient: () => ({
    users: {
      getUser: async (id: string) => {
        clerkAccounts.calls++;
        if (clerkAccounts.failNext > 0) {
          clerkAccounts.failNext--;
          throw new ClerkAPIResponseError("Service Unavailable", { data: [], status: 503 });
        }
        if (clerkAccounts.down) throw new ClerkAPIResponseError("Service Unavailable", { data: [], status: 503 });
        if (clerkAccounts.users.has(id)) return clerkAccounts.users.get(id);
        if (clerkAccounts.alive.has(id)) return { id };
        throw new ClerkAPIResponseError("Not Found", { data: [], status: 404 });
      },
    },
  }),
}));

/** A user as Clerk's backend SDK returns it (camelCase), stored as Clerk's current state. */
function setClerkUser(clerkId: string, overrides: Record<string, unknown> = {}) {
  clerkAccounts.users.set(clerkId, {
    id: clerkId,
    firstName: "Ana",
    lastName: "López",
    imageUrl: "https://img/a.png",
    primaryEmailAddressId: "em_1",
    emailAddresses: [{ id: "em_1", emailAddress: `${clerkId}@example.com`, verification: { status: "verified" } }],
    externalAccounts: [],
    unsafeMetadata: {},
    lastSignInAt: null,
    ...overrides,
  });
}

// Real referral logic; a test can make the referral task count as active, or make it throw.
vi.mock("@laneta/core/rewards", async (importOriginal) =>
  (await import("@/test/referral")).withReferralControls(await importOriginal()));

const { POST } = await import("./route");

// Real service by default; a test can make the next call fail (e.g. database down).
const failNext = vi.hoisted(() => ({ updateUser: false, deleteUser: false }));
vi.mock("@laneta/core/users", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/core/users")>();
  return {
    ...actual,
    updateUserFromClerk: (...args: Parameters<typeof actual.updateUserFromClerk>) => {
      if (failNext.updateUser) {
        failNext.updateUser = false;
        return Promise.reject(new Error("database unavailable"));
      }
      return actual.updateUserFromClerk(...args);
    },
    deleteUserByClerkId: (...args: Parameters<typeof actual.deleteUserByClerkId>) => {
      if (failNext.deleteUser) {
        failNext.deleteUser = false;
        return Promise.reject(new Error("database unavailable"));
      }
      return actual.deleteUserByClerkId(...args);
    },
  };
});

// A real signing secret, so these tests exercise Clerk's actual signature check.
const SECRET = `whsec_${randomBytes(24).toString("base64")}`;

function signedRequest(payload: object, secret = SECRET): Request {
  const body = JSON.stringify(payload);
  const id = `msg_${randomUUID()}`;
  const timestamp = new Date();
  const signature = new Webhook(secret).sign(id, timestamp, body);
  return new Request("http://localhost/api/webhooks/clerk", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": id,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": signature,
    },
    body,
  });
}

function userData(clerkId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: clerkId,
    object: "user",
    first_name: "Ana",
    last_name: "López",
    image_url: "https://img/a.png",
    primary_email_address_id: "em_1",
    email_addresses: [{ id: "em_1", email_address: `${clerkId}@Example.com`, verification: { status: "verified" } }],
    external_accounts: [{ provider: "oauth_facebook" }],
    unsafe_metadata: { referralCode: "FRIEND10" },
    last_sign_in_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  process.env.CLERK_WEBHOOK_SECRET = SECRET;
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  clerkAccounts.alive.clear();
  clerkAccounts.users.clear();
  clerkAccounts.down = false;
  clerkAccounts.failNext = 0;
  clerkAccounts.calls = 0;
  setEmailEnv();
  outbox.reset();
  referralControls.reset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("POST /api/webhooks/clerk — verification", () => {
  it("400 when the signature is from another secret", async () => {
    const other = `whsec_${randomBytes(24).toString("base64")}`;
    const res = await POST(signedRequest({ type: "user.created", data: userData(newClerkId()) }, other));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Webhook verification failed" });
  });

  it("400 when svix headers are missing", async () => {
    const res = await POST(
      new Request("http://localhost/api/webhooks/clerk", { method: "POST", body: "{}" }),
    );
    expect(res.status).toBe(400);
  });

  it("500 when the secret is not configured", async () => {
    delete process.env.CLERK_WEBHOOK_SECRET;
    const res = await POST(signedRequest({ type: "user.created", data: userData(newClerkId()) }));
    expect(res.status).toBe(500);
  });
});

describe("POST /api/webhooks/clerk — events", () => {
  it("user.created creates the user with Free plan, preferences, signup method and referral", async () => {
    const clerkId = newClerkId();
    const res = await POST(signedRequest({ type: "user.created", data: userData(clerkId) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });

    const user = await testDb.user.findUniqueOrThrow({
      where: { clerkId },
      include: { subscription: true, preferences: true },
    });
    expect(user).toMatchObject({
      email: `${clerkId}@example.com`,
      firstName: "Ana",
      lastName: "López",
      signupMethod: "facebook",
      referredBy: "FRIEND10",
      onboardingCompleted: false,
    });
    expect(user.subscription?.type).toBe("free");
    expect(user.preferences?.language).toBe("spanish");
  });

  it("user.created twice is a no-op the second time", async () => {
    const clerkId = newClerkId();
    await POST(signedRequest({ type: "user.created", data: userData(clerkId) }));
    const res = await POST(signedRequest({ type: "user.created", data: userData(clerkId, { first_name: "Other" }) }));

    expect(res.status).toBe(200);
    expect(await testDb.user.count({ where: { clerkId } })).toBe(1);
    expect((await testDb.user.findUniqueOrThrow({ where: { clerkId } })).firstName).toBe("Ana");
  });

  it("user.created sends the welcome email and the team notification, once", async () => {
    const clerkId = newClerkId();
    await POST(signedRequest({ type: "user.created", data: userData(clerkId) }));
    // A retried delivery finds the user and sends nothing.
    await POST(signedRequest({ type: "user.created", data: userData(clerkId) }));

    const user = await testDb.user.findUniqueOrThrow({ where: { clerkId } });
    expect(outbox.sent.map((e) => e.idempotencyKey).sort()).toEqual([`admin_new_user:${user.id}`, `welcome:${user.id}`]);
    const welcome = outbox.sent.find((e) => e.idempotencyKey === `welcome:${user.id}`)!;
    expect(welcome.to).toBe(`${clerkId}@example.com`);
    const team = outbox.sent.find((e) => e.idempotencyKey === `admin_new_user:${user.id}`)!;
    expect(team).toMatchObject({ to: ["team@example.com"], subject: `New signup: ${clerkId}@example.com` });

    const logs = await testDb.emailLog.findMany({ where: { userId: user.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "sent", contentJson: { type: "welcome", firstName: "Ana" } });
  });

  it("user.created still answers 200 when the emails fail; the welcome EmailLog is failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    outbox.failWith = "Resend is down";
    const clerkId = newClerkId();

    const res = await POST(signedRequest({ type: "user.created", data: userData(clerkId) }));
    expect(res.status).toBe(200);

    const user = await testDb.user.findUniqueOrThrow({ where: { clerkId } });
    const [log] = await testDb.emailLog.findMany({ where: { userId: user.id } });
    expect(log).toMatchObject({ status: "failed", errorMessage: "Resend is down" });
  });

  it("user.created that links an existing row sends no signup emails", async () => {
    const old = await createTestUser();
    await POST(
      signedRequest({
        type: "user.created",
        data: userData(newClerkId(), { email_addresses: [{ id: "em_1", email_address: old.email, verification: { status: "verified" } }] }),
      }),
    );
    expect(outbox.sent).toHaveLength(0);
  });

  it("user.created links a leftover row with the same email (missed user.deleted)", async () => {
    const old = await createTestUser();
    const clerkId = newClerkId();
    const res = await POST(
      signedRequest({
        type: "user.created",
        data: userData(clerkId, { email_addresses: [{ id: "em_1", email_address: old.email, verification: { status: "verified" } }] }),
      }),
    );

    expect(res.status).toBe(200);
    const row = await testDb.user.findUniqueOrThrow({ where: { id: old.id } });
    expect(row).toMatchObject({ clerkId, firstName: "Ana" });
    expect(await testDb.user.count({ where: { email: old.email } })).toBe(1);
  });

  it("an unexpected handling error is logged and answered 500, so Svix retries; the retry succeeds", async () => {
    const user = await createTestUser();
    setClerkUser(user.clerkId, { firstName: "Bea" });
    failNext.updateUser = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = { type: "user.updated", data: userData(user.clerkId, { first_name: "Bea" }) };

    const res = await POST(signedRequest(payload));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook handling failed" });
    expect(logged).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`failed handling user\\.updated for ${user.clerkId} \\(delivery msg_`)),
      expect.any(Error),
    );
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).firstName).toBe("");
    logged.mockRestore();

    const retry = await POST(signedRequest(payload));
    expect(retry.status).toBe(200);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).firstName).toBe("Bea");
  });

  it("user.deleted that fails unexpectedly is answered 500 and the user is kept", async () => {
    const user = await createTestUser();
    failNext.deleteUser = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(
      signedRequest({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }),
    );

    expect(res.status).toBe(500);
    expect(await testDb.user.count({ where: { id: user.id } })).toBe(1);
    logged.mockRestore();
  });

  it("user.deleted of a user other rows still reference (e.g. a segment they created) soft-deletes it: 200, the segment is kept", async () => {
    const user = await createTestUser({ role: "admin" });
    const segment = await testDb.segment.create({
      data: { name: `seg_${randomUUID()}`, audienceType: "filter", audienceConfig: {}, createdById: user.id },
    });
    try {
      const res = await POST(
        signedRequest({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }),
      );

      expect(res.status).toBe(200);
      expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).status).toBe("DELETED");
      expect(await testDb.segment.count({ where: { id: segment.id } })).toBe(1);
    } finally {
      await testDb.segment.delete({ where: { id: segment.id } });
    }
  });

  it("user.created doesn't link a row whose Clerk account still exists (stale email): 200, nothing changes", async () => {
    const owner = await createTestUser();
    clerkAccounts.alive.add(owner.clerkId);
    const clerkId = newClerkId();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await POST(
      signedRequest({
        type: "user.created",
        data: userData(clerkId, { email_addresses: [{ id: "em_1", email_address: owner.email, verification: { status: "verified" } }] }),
      }),
    );

    expect(res.status).toBe(200);
    expect(warned).toHaveBeenCalledWith(
      expect.stringContaining(`user.created ${clerkId}: email already belongs to another account`),
    );
    expect((await testDb.user.findUniqueOrThrow({ where: { id: owner.id } })).clerkId).toBe(owner.clerkId);
    expect(await testDb.user.count({ where: { clerkId } })).toBe(0);
    warned.mockRestore();
  });

  it("user.created without any email returns 200 and creates nothing", async () => {
    const clerkId = newClerkId();
    const res = await POST(signedRequest({ type: "user.created", data: userData(clerkId, { email_addresses: [] }) }));
    expect(res.status).toBe(200);
    expect(await testDb.user.count({ where: { clerkId } })).toBe(0);
  });

  it("user.created with an unverified email does not link an existing row with that email", async () => {
    const old = await createTestUser();
    const clerkId = newClerkId();
    const res = await POST(
      signedRequest({
        type: "user.created",
        data: userData(clerkId, {
          email_addresses: [{ id: "em_1", email_address: old.email, verification: { status: "unverified" } }],
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: old.id } })).clerkId).toBe(old.clerkId);
    expect(await testDb.user.count({ where: { clerkId } })).toBe(0);
  });

  it("user.updated syncs name, email and last sign-in from Clerk's current data", async () => {
    const user = await createTestUser();
    const signedIn = Date.UTC(2026, 10, 20, 12);
    setClerkUser(user.clerkId, {
      firstName: "Bea",
      lastName: null,
      emailAddresses: [{ id: "em_1", emailAddress: "NEW-" + user.email, verification: { status: "verified" } }],
      lastSignInAt: signedIn,
    });

    const res = await POST(signedRequest({ type: "user.updated", data: userData(user.clerkId, { first_name: "Bea" }) }));

    expect(res.status).toBe(200);
    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ firstName: "Bea", lastName: "", email: "new-" + user.email });
    expect(row.lastSignedInAt?.getTime()).toBe(signedIn);
  });

  it("user.updated delivered out of order never writes the older payload over newer data", async () => {
    const user = await createTestUser();
    setClerkUser(user.clerkId, { firstName: "Cruz" }); // the user renamed Bea → Cruz in Clerk
    const newer = { type: "user.updated", data: userData(user.clerkId, { first_name: "Cruz" }) };
    const older = { type: "user.updated", data: userData(user.clerkId, { first_name: "Bea" }) }; // e.g. a late retry

    expect((await POST(signedRequest(newer))).status).toBe(200);
    expect((await POST(signedRequest(older))).status).toBe(200);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).firstName).toBe("Cruz");
  });

  it("user.updated for a user since deleted in Clerk is acknowledged and changes nothing", async () => {
    const user = await createTestUser();
    const res = await POST(signedRequest({ type: "user.updated", data: userData(user.clerkId, { first_name: "Bea" }) }));
    expect(res.status).toBe(200);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).firstName).toBe("");
  });

  it("user.updated is answered 500 when Clerk can't be reached after 3 tries, so Svix retries", async () => {
    const user = await createTestUser();
    clerkAccounts.down = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(signedRequest({ type: "user.updated", data: userData(user.clerkId, { first_name: "Bea" }) }));

    expect(res.status).toBe(500);
    expect(clerkAccounts.calls).toBe(3);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).firstName).toBe("");
    logged.mockRestore();
  });

  it("user.updated retries a brief Clerk error (503) and syncs: 200", async () => {
    const user = await createTestUser();
    setClerkUser(user.clerkId, { firstName: "Bea" });
    clerkAccounts.failNext = 1;

    const res = await POST(signedRequest({ type: "user.updated", data: userData(user.clerkId, { first_name: "Bea" }) }));

    expect(res.status).toBe(200);
    expect(clerkAccounts.calls).toBe(2);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).firstName).toBe("Bea");
  });

  it("user.updated for a Clerk user we don't have is acknowledged", async () => {
    const clerkId = newClerkId();
    setClerkUser(clerkId);
    const res = await POST(signedRequest({ type: "user.updated", data: userData(clerkId) }));
    expect(res.status).toBe(200);
    expect(await testDb.user.count({ where: { clerkId } })).toBe(0);
  });

  it("user.deleted keeps the row as DELETED with its details and removes the user's preferences", async () => {
    const user = await createTestUser();
    const res = await POST(
      signedRequest({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }),
    );
    expect(res.status).toBe(200);
    expect(await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      email: user.email,
      status: "DELETED",
    });
    expect(await testDb.userPreferences.count({ where: { userId: user.id } })).toBe(0);
  });

  it("a repeated user.deleted is acknowledged and changes nothing", async () => {
    const user = await createTestUser();
    const event = { type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } };
    expect((await POST(signedRequest(event))).status).toBe(200);
    const { deletedAt } = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });

    expect((await POST(signedRequest(event))).status).toBe(200);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).deletedAt).toEqual(deletedAt);
  });

  it("acknowledges event types it doesn't handle", async () => {
    const res = await POST(signedRequest({ type: "session.created", data: { id: "sess_1", object: "session" } }));
    expect(res.status).toBe(200);
  });
});

describe("POST /api/webhooks/clerk — signup referral", () => {
  /** A referrer with a fresh code (lowercase in the payload: codes match case-insensitively). */
  async function referrer() {
    const user = await createTestUser();
    const code = randomBytes(4).toString("hex").toUpperCase();
    await testDb.referralCode.create({ data: { userId: user.id, code } });
    return { user, code };
  }
  const created = (clerkId: string, referralCode: unknown) =>
    signedRequest({ type: "user.created", data: userData(clerkId, { unsafe_metadata: { referralCode } }) });

  it("applies a valid code: referral recorded and the referrer awarded once, also across a retried delivery", async () => {
    referralControls.taskActive = true;
    const ref = await referrer();
    const clerkId = newClerkId();

    expect((await POST(created(clerkId, ref.code.toLowerCase()))).status).toBe(200);
    expect((await POST(created(clerkId, ref.code))).status).toBe(200); // Svix retry

    const user = await testDb.user.findUniqueOrThrow({ where: { clerkId } });
    expect(user.referralAppliedAt).toBeInstanceOf(Date);
    expect(user.referredBy).toBe(ref.code);
    expect((await testDb.referralCode.findUniqueOrThrow({ where: { code: ref.code } })).signupCount).toBe(1);
    const awards = await testDb.pointTransaction.findMany({ where: { userId: ref.user.id } });
    expect(awards).toHaveLength(1);
    expect(awards[0]).toMatchObject({ type: "earned", dedupKey: `referral:${user.id}` });
    const task = await testDb.rewardTask.findUniqueOrThrow({ where: { type: "referral" } });
    expect((await testDb.userPoints.findUniqueOrThrow({ where: { userId: ref.user.id } })).totalPoints.toString()).toBe(
      task.points.toString(),
    );
  });

  it("records the referral without points while the referral task is inactive (as seeded)", async () => {
    const ref = await referrer();
    const clerkId = newClerkId();

    expect((await POST(created(clerkId, ref.code))).status).toBe(200);

    expect((await testDb.user.findUniqueOrThrow({ where: { clerkId } })).referralAppliedAt).toBeInstanceOf(Date);
    expect((await testDb.referralCode.findUniqueOrThrow({ where: { code: ref.code } })).signupCount).toBe(1);
    expect(await testDb.pointTransaction.count({ where: { userId: ref.user.id } })).toBe(0);
  });

  it("an unknown code still answers 200 and records nothing", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const clerkId = newClerkId();

    const res = await POST(created(clerkId, "NOPE0000"));

    expect(res.status).toBe(200);
    const user = await testDb.user.findUniqueOrThrow({ where: { clerkId } });
    expect(user.referralAppliedAt).toBeNull();
    expect(await testDb.pointTransaction.count({ where: { dedupKey: `referral:${user.id}` } })).toBe(0);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining(`signup referral code for user ${user.id} is unknown`));
  });

  it("a user.created that links an existing row doesn't apply the code (not a new signup)", async () => {
    referralControls.taskActive = true;
    const ref = await referrer();
    const old = await createTestUser();

    const res = await POST(
      signedRequest({
        type: "user.created",
        data: userData(newClerkId(), {
          email_addresses: [{ id: "em_1", email_address: old.email, verification: { status: "verified" } }],
          unsafe_metadata: { referralCode: ref.code },
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: old.id } })).referralAppliedAt).toBeNull();
    expect((await testDb.referralCode.findUniqueOrThrow({ where: { code: ref.code } })).signupCount).toBe(0);
    expect(await testDb.pointTransaction.count({ where: { userId: ref.user.id } })).toBe(0);
  });

  it("a rewards error is reported and the webhook still answers 200 with the user created", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    referralControls.failNext = true;
    const ref = await referrer();
    const clerkId = newClerkId();

    const res = await POST(created(clerkId, ref.code));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    const user = await testDb.user.findUniqueOrThrow({ where: { clerkId } });
    expect(user.referralAppliedAt).toBeNull();
    expect(logged).toHaveBeenCalledWith(
      "[clerk-webhook]",
      expect.objectContaining({ message: "rewards unavailable" }),
      { step: "signup-referral" },
    );
  });
});

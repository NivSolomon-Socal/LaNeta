import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const resendSend = vi.fn();
vi.mock("@laneta/core/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/core/email")>();
  return { ...actual, resendSender: () => ({ send: resendSend }) };
});

const suppress = await import("./suppress/route");
const test = await import("./test/route");
const stats = await import("./stats/route");
const logs = await import("./logs/route");

const KEY = "test-internal-key-0123456789";
const req = (path: string, init: { method?: string; body?: unknown } = {}) =>
  new Request(`http://localhost/api${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: "Bearer valid", "content-type": "application/json" },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });

const adminIds: string[] = [];
async function signIn(role: "user" | "admin" = "admin") {
  const u = await createTestUser({ role });
  adminIds.push(u.id);
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  verifyToken.mockReset();
  resendSend.mockReset();
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(async () => {
  setRateLimiter(undefined);
  await testDb.auditLog.deleteMany({ where: { adminId: { in: adminIds.splice(0) } } });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("access", () => {
  it("401 without a token, 403 for a plain user, the API key works", async () => {
    expect((await stats.GET(new Request("http://localhost/api/admin/email/stats"), routeCtx)).status).toBe(401);
    await signIn("user");
    const res = await logs.GET(req("/admin/email/logs"), routeCtx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Forbidden - insufficient role" });

    const viaKey = await stats.GET(new Request("http://localhost/api/admin/email/stats", { headers: { "x-api-key": KEY } }), routeCtx);
    expect(viaKey.status).toBe(200);
  });
});

describe("POST /email/suppress", () => {
  it("suppresses dead users and audits it", async () => {
    const admin = await signIn();
    const dead = await createTestUser();
    await testDb.emailLog.create({
      data: { userId: dead.id, subject: "s", recipient: dead.email, status: "delivered", deliveredAt: new Date(Date.now() - 5 * 86_400_000), createdAt: new Date(Date.now() - 5 * 86_400_000) },
    });
    const res = await suppress.POST(req("/admin/email/suppress", { method: "POST" }), routeCtx);
    const body = (await res.json()) as { success: boolean; suppressed: number };
    expect(body.success).toBe(true);
    expect(body.suppressed).toBeGreaterThanOrEqual(1);
    expect((await testDb.userPreferences.findUniqueOrThrow({ where: { userId: dead.id } })).alerts).toBe(false);
    expect(await testDb.auditLog.findMany({ where: { adminId: admin.id } })).toMatchObject([
      { action: "email.suppress", details: { suppressed: body.suppressed } },
    ]);
  });
});

describe("POST /email/test", () => {
  const post = (body: unknown) => test.POST(req("/admin/email/test", { method: "POST", body }), routeCtx);

  it("validates with the old error strings", async () => {
    await signIn();
    const missing = await post({ to: "x@y.z" });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ success: false, error: "Missing required fields: to, type" });
    const invalid = await post({ to: "x@y.z", type: "nope" });
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: string }).error).toMatch(/^Invalid type\. Must be one of: welcome/);
  });

  it("sends and audits; a Resend error is a 500 with its message", async () => {
    const admin = await signIn();
    resendSend.mockResolvedValueOnce({ ok: true, id: "re_1" });
    const res = await post({ to: "x@y.z", type: "welcome" });
    expect(await res.json()).toEqual({ success: true, resendId: "re_1" });
    expect(await testDb.auditLog.findMany({ where: { adminId: admin.id } })).toMatchObject([
      { action: "email.test_sent", targetType: "email", details: { to: "x@y.z", type: "welcome" } },
    ]);

    resendSend.mockResolvedValueOnce({ ok: false, error: "bad domain" });
    const failed = await post({ to: "x@y.z", type: "admin_notification" });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ success: false, error: "bad domain" });
  });

  it("is rate limited to 10 a minute", async () => {
    await signIn();
    resendSend.mockResolvedValue({ ok: true, id: "re" });
    for (let i = 0; i < 10; i++) expect((await post({ to: "x@y.z", type: "welcome" })).status).toBe(200);
    expect((await post({ to: "x@y.z", type: "welcome" })).status).toBe(429);
  });
});

describe("GET /email/stats and /email/logs", () => {
  it("stats has the old shape", async () => {
    await signIn();
    const body = await (await stats.GET(req("/admin/email/stats?days=7"), routeCtx)).json();
    expect(body).toMatchObject({ period: "7 days", total: expect.any(Number), openRate: expect.any(Number), bounceRate: expect.any(Number) });
  });

  it("logs lists and exports CSV", async () => {
    await signIn();
    const u = await createTestUser();
    const subject = `route-${u.id}`;
    await testDb.emailLog.create({ data: { userId: u.id, subject, recipient: u.email, status: "sent" } });
    const json = (await (await logs.GET(req(`/admin/email/logs?search=${subject}`), routeCtx)).json()) as { total: number; logs: { subject: string }[] };
    expect(json).toMatchObject({ total: 1, page: 1, limit: 20, totalPages: 1, logs: [{ subject }] });

    const csv = await logs.GET(req(`/admin/email/logs?search=${subject}&format=csv`), routeCtx);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toMatch(/email-logs-\d{4}-\d{2}-\d{2}\.csv/);
    expect(await csv.text()).toContain(subject);
  });
});

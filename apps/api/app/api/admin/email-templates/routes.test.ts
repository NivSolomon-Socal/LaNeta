import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const list = await import("./route");
const one = await import("./[type]/route");
const reset = await import("./[type]/reset/route");

// Types this file overwrites (rows saved before and restored after; other files don't use them).
const TYPES = ["weekly_digest", "promotion"] as const;
const KEY = "test-internal-key-0123456789";
let saved: Awaited<ReturnType<typeof testDb.emailTemplate.findMany>> = [];

function req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost/api/admin/email-templates${path}`, {
    method,
    headers: { authorization: "Bearer valid", "content-type": "application/json", ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}
const ctx = (type: string) => ({ params: Promise.resolve({ type }) });
async function signIn(role: "user" | "admin") {
  const u = await createTestUser({ role });
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}
async function audit(type: string) {
  const rows = await testDb.auditLog.findMany({ where: { targetType: "EmailTemplate" }, orderBy: { createdAt: "asc" } });
  const mine = rows.filter((r) => (r.details as { type?: string } | null)?.type === type);
  return mine;
}
const seedSystem = (type: (typeof TYPES)[number], extra = {}) =>
  testDb.emailTemplate.create({
    data: { type, name: `t-${type}-${Date.now()}`, subject: "Sys", isSystem: true, introHtml: "i", outroHtml: "o", ctaText: "c", ctaUrl: "u", ...extra },
  });

beforeEach(async () => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
  saved = await testDb.emailTemplate.findMany({ where: { type: { in: [...TYPES] } } });
  await testDb.emailTemplate.deleteMany({ where: { type: { in: [...TYPES] } } });
});
afterEach(async () => {
  setRateLimiter(undefined);
  await testDb.auditLog.deleteMany({
    where: { targetType: "EmailTemplate", OR: TYPES.map((type) => ({ details: { path: ["type"], equals: type } })) },
  });
  await testDb.emailTemplate.deleteMany({ where: { type: { in: [...TYPES] } } });
  if (saved.length) await testDb.emailTemplate.createMany({ data: saved.map((r) => ({ ...r, variables: r.variables ?? [] })) });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("email templates admin", () => {
  it("is admin only", async () => {
    expect((await list.GET(new Request("http://localhost/api/admin/email-templates"), routeCtx)).status).toBe(401);
    await signIn("user");
    expect((await list.GET(req("GET", ""), routeCtx)).status).toBe(403);
    expect((await one.PUT(req("PUT", "/promotion", { subject: "x" }), ctx("promotion"))).status).toBe(403);
  });

  it("lists, and gets with 400/404", async () => {
    await signIn("admin");
    await seedSystem("promotion");
    const items = (await (await list.GET(req("GET", ""), routeCtx)).json()).items as { type: string }[];
    expect(items.map((i) => i.type)).toContain("promotion");
    expect(items.map((i) => i.type)).toEqual([...items.map((i) => i.type)].sort());

    expect(await (await one.GET(req("GET", "/promotion"), ctx("promotion"))).json()).toMatchObject({ type: "promotion", subject: "Sys" });
    const bad = await one.GET(req("GET", "/nope"), ctx("nope"));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ success: false, error: "Unknown template type" });
    expect((await one.GET(req("GET", "/weekly_digest"), ctx("weekly_digest"))).status).toBe(404);
  });

  it("creates on PUT (subject required), updates, audits, and refuses htmlContent on system templates", async () => {
    const admin = await signIn("admin");
    const noSubject = await one.PUT(req("PUT", "/weekly_digest", { introHtml: "x" }), ctx("weekly_digest"));
    expect(noSubject.status).toBe(400);
    expect((await noSubject.json()).error).toBe("subject is required to create a template");

    const created = await one.PUT(req("PUT", "/weekly_digest", { subject: "Hola", htmlContent: "<p>h</p>", ctaText: "Go", bogus: 1 }), ctx("weekly_digest"));
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ type: "weekly_digest", name: "weekly_digest", subject: "Hola", htmlContent: "<p>h</p>", ctaText: "Go", isSystem: false, isActive: true });

    const updated = await one.PUT(req("PUT", "/weekly_digest", { subject: "Nuevo", ctaText: null, isActive: false }), ctx("weekly_digest"));
    expect(await updated.json()).toMatchObject({ subject: "Nuevo", ctaText: null, isActive: false, htmlContent: "<p>h</p>" });
    const logs = await audit("weekly_digest");
    expect(logs.map((l) => l.action)).toEqual(["email_template.update", "email_template.update"]);
    expect(logs[1]).toMatchObject({ adminId: admin.id });
    expect(logs[1]!.details).toEqual({ type: "weekly_digest", fields: ["subject", "ctaText", "isActive"] });

    await seedSystem("promotion");
    const html = await one.PUT(req("PUT", "/promotion", { htmlContent: "<p>x</p>" }), ctx("promotion"));
    expect(html.status).toBe(400);
    expect((await html.json()).error).toBe("htmlContent cannot be set on system templates (body is code-controlled)");
    expect((await one.PUT(req("PUT", "/nope", { subject: "x" }), ctx("nope"))).status).toBe(400);
    expect((await one.PUT(req("PUT", "/promotion", "junk" as never), ctx("promotion"))).status).toBe(200);
  });

  it("deletes custom templates, refuses system ones", async () => {
    await signIn("admin");
    await one.PUT(req("PUT", "/weekly_digest", { subject: "S" }), ctx("weekly_digest"));
    expect(await (await one.DELETE(req("DELETE", "/weekly_digest"), ctx("weekly_digest"))).json()).toEqual({ success: true });
    expect((await one.DELETE(req("DELETE", "/weekly_digest"), ctx("weekly_digest"))).status).toBe(404);
    expect((await audit("weekly_digest")).map((l) => l.action)).toEqual(["email_template.update", "email_template.delete"]);

    await seedSystem("promotion");
    const sys = await one.DELETE(req("DELETE", "/promotion"), ctx("promotion"));
    expect(sys.status).toBe(409);
    expect((await sys.json()).error).toBe("System templates cannot be deleted. Use the reset endpoint to clear overrides.");
    expect((await one.DELETE(req("DELETE", "/nope"), ctx("nope"))).status).toBe(400);
  });

  it("resets system templates only, with the API key too", async () => {
    await seedSystem("promotion");
    const res = await reset.POST(req("POST", "/promotion/reset", undefined, { "x-api-key": KEY, authorization: "" }), ctx("promotion"));
    expect(await res.json()).toMatchObject({ type: "promotion", subject: "Sys", introHtml: null, outroHtml: null, ctaText: null, ctaUrl: null });
    expect(await audit("promotion")).toMatchObject([{ action: "email_template.reset", adminId: null }]);

    await signIn("admin");
    expect((await reset.POST(req("POST", "/weekly_digest/reset"), ctx("weekly_digest"))).status).toBe(404);
    await one.PUT(req("PUT", "/weekly_digest", { subject: "S" }), ctx("weekly_digest"));
    const notSystem = await reset.POST(req("POST", "/weekly_digest/reset"), ctx("weekly_digest"));
    expect(notSystem.status).toBe(400);
    expect((await notSystem.json()).error).toBe("Reset only applies to system templates");
    expect((await reset.POST(req("POST", "/nope/reset"), ctx("nope"))).status).toBe(400);
  });

  it("rate limits changes at 10 a minute", async () => {
    await signIn("admin");
    for (let i = 0; i < 10; i++) expect((await one.PUT(req("PUT", "/weekly_digest", { subject: `s${i}` }), ctx("weekly_digest"))).status).toBe(200);
    expect((await one.PUT(req("PUT", "/weekly_digest", { subject: "x" }), ctx("weekly_digest"))).status).toBe(429);
  });
});

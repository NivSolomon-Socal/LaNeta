import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

const signup = await import("./signup/route");
const fd = await import("./fd/route");

const SECRET = "genius-test-secret";
const get = (path: string, query: string) => new Request(`http://localhost/api/webhooks/genius${path}?${query}`);

async function userWithClick() {
  const user = await createTestUser();
  const clickId = `click_${randomUUID()}`;
  await testDb.user.update({ where: { id: user.id }, data: { clickId } });
  return { user, clickId };
}

beforeEach(() => {
  process.env.GENIUS_POSTBACK_SECRET = SECRET;
});
afterEach(async () => {
  await cleanupTestUsers();
  await testDb.geniusPendingConversion.deleteMany({ where: { clickId: { startsWith: "click_" } } });
});
afterAll(() => testDb.$disconnect());

describe("GET /api/webhooks/genius/signup and /fd", () => {
  it("500 and nothing awarded when GENIUS_POSTBACK_SECRET isn't set", async () => {
    delete process.env.GENIUS_POSTBACK_SECRET;
    const { user, clickId } = await userWithClick();
    const res = await signup.GET(get("/signup", `clickid=${clickId}`));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook secret not configured" });
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it.each(["", "secret=wrong", `secret=${SECRET}x`])("401 unauthorized for %j, nothing awarded", async (secretQuery) => {
    const { user, clickId } = await userWithClick();
    const res = await signup.GET(get("/signup", `${secretQuery}&clickid=${clickId}`));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "unauthorized" });
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it("200 clickid is required", async () => {
    const res = await fd.GET(get("/fd", `secret=${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: false, error: "clickid is required" });
  });

  it("200 matched false, queued, for an unknown click id", async () => {
    const clickId = `click_nobody_${randomUUID()}`;
    const res = await fd.GET(get("/fd", `secret=${SECRET}&click_id=${clickId}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, matched: false, queued: true });
    expect(await testDb.geniusPendingConversion.count({ where: { clickId, conversion: "caliente_fd" } })).toBe(1);
  });

  it("a banned user's postback awards nothing", async () => {
    const { user, clickId } = await userWithClick();
    await testDb.user.update({ where: { id: user.id }, data: { isBanned: true } });
    const res = await signup.GET(get("/signup", `secret=${SECRET}&clickid=${clickId}`));
    expect(await res.json()).toEqual({ success: true, matched: false, queued: true });
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it("signup awards caliente_signup once; fd awards caliente_fd", async () => {
    const { user, clickId } = await userWithClick();

    const first = await signup.GET(get("/signup", `secret=${SECRET}&clickid=${clickId}`));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ success: true, matched: true, awarded: true });

    const again = await signup.GET(get("/signup", `secret=${SECRET}&clickid=${clickId}`));
    expect(await again.json()).toEqual({ success: true, matched: true, awarded: false });

    const deposit = await fd.GET(get("/fd", `secret=${SECRET}&subid=${clickId}`));
    expect(await deposit.json()).toEqual({ success: true, matched: true, awarded: true });

    const types = await testDb.pointTransaction.findMany({ where: { userId: user.id }, select: { task: { select: { type: true } } } });
    expect(types.map((t) => t.task?.type).sort()).toEqual(["caliente_fd", "caliente_signup"]);
    expect((await testDb.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("8");
  });
});

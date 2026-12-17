import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const effects = vi.hoisted(() => ({ queueModeration: vi.fn(), awardPoints: vi.fn(), emit: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/comment-effects", () => ({ commentEffects: effects }));

const { POST } = await import("./route");

const report = (id: string, body: unknown, auth = true) =>
  POST(
    new Request(`http://localhost/api/comments/${id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(auth && { authorization: "Bearer valid" }) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
const signInAs = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });

async function newComment() {
  const author = await createTestUser();
  return testDb.comment.create({ data: { eventId: "ev_report", userId: author.id, content: "hola" } });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("POST /api/comments/:id/report", () => {
  it("401 without a session", async () => {
    expect((await report(randomUUID(), { reason: "spam" }, false)).status).toBe(401);
  });

  it("records the report, then 409 for a second one", async () => {
    const c = await newComment();
    signInAs((await createTestUser()).clerkId);

    const res = await report(c.id, { reason: "spam", details: "x".repeat(400) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect((await testDb.commentReport.findFirst({ where: { commentId: c.id } }))?.details).toHaveLength(300);

    const again = await report(c.id, { reason: "other" });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ success: false, error: "You have already reported this comment" });
  });

  it("flags the comment at the third report", async () => {
    const c = await newComment();
    for (let i = 0; i < 3; i += 1) {
      signInAs((await createTestUser()).clerkId);
      expect((await report(c.id, { reason: "harassment" })).status).toBe(200);
    }
    expect((await testDb.comment.findUnique({ where: { id: c.id } }))?.status).toBe("flagged");
  });

  it("400 for a missing or unknown reason", async () => {
    const c = await newComment();
    signInAs((await createTestUser()).clerkId);
    for (const body of [{}, { reason: "rude" }]) {
      const res = await report(c.id, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ success: false, error: "Valid reason is required" });
    }
  });

  it("404 for a missing, removed or malformed comment", async () => {
    const c = await newComment();
    await testDb.comment.update({ where: { id: c.id }, data: { status: "removed" } });
    signInAs((await createTestUser()).clerkId);
    for (const id of [c.id, randomUUID(), "nope"]) {
      const res = await report(id, { reason: "spam" });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: "Comment not found" });
    }
  });
});

describe("POST /api/comments/:id/report side effects", () => {
  beforeEach(() => Object.values(effects).forEach((fn) => fn.mockClear()));

  it("sends comment_reported after a new report, nothing for a repeat", async () => {
    const c = await newComment();
    const reporter = await createTestUser();
    signInAs(reporter.clerkId);
    await report(c.id, { reason: "spam" });
    expect((await report(c.id, { reason: "spam" })).status).toBe(409);
    expect(effects.track).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenCalledWith(
      reporter.id,
      "comment_reported",
      expect.objectContaining({ comment_id: c.id, reason: "spam", details: null, comment_author_id: c.userId, content: c.content }),
    );
  });
});

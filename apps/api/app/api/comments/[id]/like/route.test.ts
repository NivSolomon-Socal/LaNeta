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

const like = (id: string, auth = true) =>
  POST(
    new Request(`http://localhost/api/comments/${id}/like`, { method: "POST", headers: auth ? { authorization: "Bearer valid" } : {} }),
    { params: Promise.resolve({ id }) },
  );
const signInAs = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("POST /api/comments/:id/like", () => {
  it("401 without a session", async () => {
    expect((await like(randomUUID(), false)).status).toBe(401);
  });

  it("toggles the like and likesCount", async () => {
    const author = await createTestUser();
    const fan = await createTestUser();
    const c = await testDb.comment.create({ data: { eventId: "ev_like", userId: author.id, content: "hola" } });
    signInAs(fan.clerkId);

    const first = await like(c.id);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ success: true, data: { liked: true } });
    expect((await testDb.comment.findUnique({ where: { id: c.id } }))?.likesCount).toBe(1);

    expect(await (await like(c.id)).json()).toEqual({ success: true, data: { liked: false } });
    expect((await testDb.comment.findUnique({ where: { id: c.id } }))?.likesCount).toBe(0);
  });

  it("404 for a missing, removed or malformed comment", async () => {
    const user = await createTestUser();
    const c = await testDb.comment.create({ data: { eventId: "ev_like", userId: user.id, content: "hola", status: "removed" } });
    signInAs(user.clerkId);
    for (const id of [c.id, randomUUID(), "nope"]) {
      const res = await like(id);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: "Comment not found" });
    }
  });
});

describe("POST /api/comments/:id/like side effects", () => {
  beforeEach(() => Object.values(effects).forEach((fn) => fn.mockClear()));

  it("sends comment:liked after a like, nothing for a missing comment", async () => {
    const fan = await createTestUser();
    signInAs(fan.clerkId);
    expect((await like(randomUUID())).status).toBe(404);
    expect(effects.track).not.toHaveBeenCalled();

    const c = await testDb.comment.create({ data: { eventId: "ev_like", userId: fan.id, content: "hola" } });
    await like(c.id);
    expect(effects.emit).toHaveBeenCalledWith("comments:ev_like", "comment:liked", { commentId: c.id });
    expect(effects.track).toHaveBeenCalledWith(fan.id, "comment_liked", {
      comment_id: c.id,
      event_id: "ev_like",
      liked: true,
      comment_author_id: fan.id,
      content: "hola",
      likes_after: 1,
    });
  });
});

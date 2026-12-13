import { randomUUID } from "node:crypto";
import { MemoryRateLimiter } from "@laneta/redis";
import { seedBannedWords } from "@laneta/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS, setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const effects = vi.hoisted(() => ({ queueModeration: vi.fn(), awardPoints: vi.fn(), emit: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/comment-effects", () => ({ commentEffects: effects }));

const { POST } = await import("./route");

let eventId: string;

function postComment(body: unknown, { auth = true, raw }: { auth?: boolean; raw?: string } = {}): Promise<Response> {
  const req = new Request("http://localhost/api/comments", {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth && { authorization: "Bearer valid" }) },
    body: raw ?? JSON.stringify(body),
  });
  return POST(req, routeCtx);
}
const signInAs = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });

beforeAll(async () => {
  await seedBannedWords(testDb);
});
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  delete process.env.RATE_LIMIT_ENABLED;
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
  eventId = `ev_${randomUUID()}`;
});
afterEach(cleanupTestUsers);
afterAll(() => {
  setRateLimiter(undefined);
  return testDb.$disconnect();
});

describe("POST /api/comments", () => {
  it("401 without a session", async () => {
    const res = await postComment({ eventId, content: "hola" }, { auth: false });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "Unauthorized - authentication required" });
  });

  it("403 for a banned account (withAuth)", async () => {
    const user = await createTestUser({ isBanned: true });
    signInAs(user.clerkId);
    expect((await postComment({ eventId, content: "hola" })).status).toBe(403);
  });

  it("201 with the comment and its author", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await postComment({ eventId, content: "  ¡Vamos!  ", eventName: "América vs Chivas" });
    expect(res.status).toBe(201);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("10");
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      data: { eventId, content: "¡Vamos!", eventName: "América vs Chivas", status: "active", parentId: null, user: { id: user.id } },
    });
    expect(body.data.user.email).toBeUndefined();
  });

  it("posts a reply and refuses a reply to a reply", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const parent = (await (await postComment({ eventId, content: "top" })).json()).data;
    const reply = await postComment({ eventId, content: "reply", parentId: parent.id });
    expect(reply.status).toBe(201);
    const nested = await postComment({ eventId, content: "nested", parentId: (await reply.json()).data.id });
    expect(nested.status).toBe(400);
    expect(await nested.json()).toEqual({ success: false, error: "Cannot reply to a reply" });
  });

  it("404 for a missing parent", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await postComment({ eventId, content: "x", parentId: randomUUID() });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "Parent comment not found" });
  });

  it.each([
    [{ content: "hola" }, "eventId and content are required"],
    [{ eventId: "e", content: "   " }, "eventId and content are required"],
    [{ eventId: "e", content: "a".repeat(501) }, "Comment must be 500 characters or less"],
    [{ eventId: "e".repeat(129), content: "hola" }, "eventId must be 128 characters or less"],
  ])("400 for %j", async (body, error) => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await postComment(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error });
  });

  it("400 for a body that isn't JSON", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await postComment(undefined, { raw: "{not json" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("eventId and content are required");
  });

  it("400 for banned words", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await postComment({ eventId, content: "eres un p3nd3jo" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Your comment contains inappropriate content. Please revise." });
  });

  it("403 while the user has a comment ban", async () => {
    const user = await createTestUser();
    await testDb.commentBan.create({ data: { userId: user.id, bannedBy: "admin" } });
    signInAs(user.clerkId);
    const res = await postComment({ eventId, content: "hola" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "You are banned from commenting" });
  });

  it("does not count an invalid body against the hourly limit", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    for (let i = 0; i < RATE_LIMITS.comment.limit + 2; i += 1) {
      expect((await postComment({ eventId, content: "   " })).status).toBe(400);
    }
    expect((await postComment({ eventId, content: "hola" })).status).toBe(201);
  });

  it("allows 10 comments an hour per user, then 429", async () => {
    const user = await createTestUser();
    const other = await createTestUser();
    signInAs(user.clerkId);
    for (let i = 0; i < RATE_LIMITS.comment.limit; i += 1) {
      expect((await postComment({ eventId, content: `c${i}` })).status).toBe(201);
    }
    const blocked = await postComment({ eventId, content: "one more" });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({
      success: false,
      error: "Comment limit reached. You can post up to 10 comments per hour.",
      retryAfter: expect.any(Number),
    });
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(await testDb.comment.count({ where: { eventId } })).toBe(10);

    // Counted per user, not per IP.
    signInAs(other.clerkId);
    expect((await postComment({ eventId, content: "mine" })).status).toBe(201);
  });
});

describe("POST /api/comments side effects", () => {
  beforeEach(() => Object.values(effects).forEach((fn) => fn.mockClear()));

  it("runs the side effects after posting, none when refused", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    expect((await postComment({ eventId, content: "qué pendejada" })).status).toBe(400);
    expect(effects.queueModeration).not.toHaveBeenCalled();

    const { data } = (await (await postComment({ eventId, content: "hola" })).json()) as { data: { id: string } };
    expect(effects.queueModeration).toHaveBeenCalledWith(data.id);
    expect(effects.awardPoints).toHaveBeenCalledWith(expect.objectContaining({ userId: user.id, dedupKey: `comment:${data.id}` }));
    expect(effects.emit).toHaveBeenCalledWith(`comments:${eventId}`, "comment:new", expect.anything());
    expect(effects.track).toHaveBeenCalledWith(user.id, "comment_posted", expect.anything());
  });
});

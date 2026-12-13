import { describe, expect, it, vi } from "vitest";
import { moderationConsumer } from "./moderation";

describe("moderationConsumer", () => {
  it("uses laneta-server's settings: queue comment-moderation, 3 at a time", () => {
    expect(moderationConsumer()).toMatchObject({ queue: "comment-moderation", concurrency: 3 });
  });

  it("flags a toxic active comment and leaves a clean one", async () => {
    const rows: Record<string, { status: string; content: string }> = {
      bad: { status: "active", content: "scam link" },
      ok: { status: "active", content: "vamos" },
    };
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db: any = { comment: { findUnique: async ({ where }: any) => rows[where.id] ?? null, updateMany } };
    const classifier = { classify: async (c: string) => ({ toxic: c === "scam link", reason: "spam" }) };
    const consumer = moderationConsumer({ db, classifier });
    expect(await consumer.process({ data: { commentId: "bad" } } as any, "")).toBe("flagged");
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "flagged", moderationNote: "spam" } }));
    expect(await consumer.process({ data: { commentId: "ok" } } as any, "")).toBe("clean");
    expect(await consumer.process({ data: { commentId: "gone" } } as any, "")).toBe("skipped");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const emitToRoom = vi.fn();
const queueCommentModeration = vi.fn();
vi.mock("@laneta/core/realtime", () => ({ emitToRoom }));
vi.mock("@laneta/core/comments", () => ({ queueCommentModeration }));

beforeEach(() => vi.clearAllMocks());

describe("commentEffects", () => {
  it("queues moderation and publishes socket events to the room", async () => {
    const { commentEffects } = await import("./comment-effects");
    commentEffects.queueModeration("c1");
    expect(queueCommentModeration).toHaveBeenCalledWith("c1");
    commentEffects.emit("comments:e1", "comment:liked", { commentId: "c1" });
    expect(emitToRoom).toHaveBeenCalledWith("comments:e1", "comment:liked", { commentId: "c1" });
  });
});

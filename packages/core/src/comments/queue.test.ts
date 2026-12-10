import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMENT_MODERATION_JOB, COMMENT_MODERATION_JOB_OPTIONS } from "./moderation";
import { closeModerationQueue, queueCommentModeration, setModerationQueue } from "./queue";

afterEach(async () => {
  await closeModerationQueue();
  vi.unstubAllEnvs();
});

describe("queueCommentModeration", () => {
  it("adds a `moderate` job with laneta-server's options", async () => {
    const add = vi.fn(async () => ({ id: "7" }));
    const close = vi.fn(async () => undefined);
    setModerationQueue({ add, close });
    await expect(queueCommentModeration("c1")).resolves.toEqual({ queued: true, jobId: "7" });
    expect(add).toHaveBeenCalledWith(COMMENT_MODERATION_JOB, { commentId: "c1" }, COMMENT_MODERATION_JOB_OPTIONS);
    expect(COMMENT_MODERATION_JOB_OPTIONS).toMatchObject({ delay: 2000, attempts: 2, removeOnComplete: 100, removeOnFail: 50 });
  });

  it("propagates a queue failure so the effects wrapper can log it", async () => {
    setModerationQueue({ add: async () => { throw new Error("redis down"); }, close: async () => undefined });
    await expect(queueCommentModeration("c1")).rejects.toThrow("redis down");
  });

  it("closes the queue it was given", async () => {
    const close = vi.fn(async () => undefined);
    setModerationQueue({ add: async () => ({}), close });
    await closeModerationQueue();
    expect(close).toHaveBeenCalled();
  });
});

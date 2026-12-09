import { afterEach, describe, expect, it, vi } from "vitest";
import { commentRoom, fireAndForget, noopCommentEffects } from "./effects";

afterEach(() => vi.restoreAllMocks());

describe("fireAndForget", () => {
  it("runs the effect right away", () => {
    const run = vi.fn();
    fireAndForget("x", run);
    expect(run).toHaveBeenCalledOnce();
  });

  it("logs and swallows a throw", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      fireAndForget("emit", () => {
        throw new Error("boom");
      }),
    ).not.toThrow();
    expect(error).toHaveBeenCalledWith("[comments] emit failed:", "boom");
  });

  it("logs and swallows a rejected promise, without waiting for it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fireAndForget("points", () => Promise.reject(new Error("db down")));
    expect(error).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(error).toHaveBeenCalledWith("[comments] points failed:", "db down");
  });
});

it("names rooms and has a no-op default", () => {
  expect(commentRoom("ev_1")).toBe("comments:ev_1");
  expect(noopCommentEffects.emit("comments:ev_1", "comment:liked", { commentId: "c" })).toBeUndefined();
});

import { describe, expect, it, vi } from "vitest";
import type { AccumulationStats } from "./pipeline";
import { createTopEventsRunner } from "./runner";

const stats: AccumulationStats = { expired: 1, existing: 2, candidates: 3, newlySelected: 1, total: 3 };

describe("createTopEventsRunner", () => {
  it("runs the accumulation, passing the alert on, and remembers the result", async () => {
    const onNewGames = vi.fn();
    const runAccumulation = vi.fn(async () => stats);
    const onFinished = vi.fn();
    let t = 0;
    const runner = createTopEventsRunner({ pipeline: { runAccumulation }, onNewGames, onFinished, now: () => new Date((t += 2500)) });
    expect(await runner.run()).toBe("completed");
    expect(runAccumulation).toHaveBeenCalledWith(onNewGames);
    expect(runner.status()).toMatchObject({ isRunning: false, lastAccumulationStats: stats, lastExecution: { success: true, accumulation: stats, duration: "2.50s" } });
    expect(onFinished).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it("a second call during a run does nothing and says so", async () => {
    let finish!: (s: AccumulationStats) => void;
    const runAccumulation = vi.fn(() => new Promise<AccumulationStats>((r) => (finish = r)));
    const runner = createTopEventsRunner({ pipeline: { runAccumulation } });
    const first = runner.run();
    expect(runner.status().isRunning).toBe(true);
    expect(await runner.run()).toBe("already_running");
    finish(stats);
    expect(await first).toBe("completed");
    expect(runAccumulation).toHaveBeenCalledTimes(1);
  });

  it("a failed run is recorded, reported, and doesn't block the next one", async () => {
    const runAccumulation = vi.fn().mockRejectedValueOnce(new Error("feed down")).mockResolvedValueOnce(stats);
    const onFinished = vi.fn();
    const runner = createTopEventsRunner({ pipeline: { runAccumulation }, onFinished });
    expect(await runner.run()).toBe("failed");
    expect(runner.status().lastExecution).toMatchObject({ success: false, error: "feed down", accumulation: null });
    expect(onFinished).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: "feed down" }));
    expect(await runner.run()).toBe("completed");
    expect(runner.status().lastAccumulationStats).toEqual(stats);
  });
});

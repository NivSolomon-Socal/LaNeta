import cron from "node-cron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { campaignStepsJob } from "./campaign-steps";
import { digestJob } from "./digest";
import { tremendousStuckOrdersJob } from "./tremendous-stuck-orders";

const ctx = { trigger: "schedule" as const };

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("schedules", () => {
  it("are valid cron expressions with laneta-server's timing", () => {
    const jobs = [
      [campaignStepsJob({ runDueSteps: async () => 0 }), "* * * * *"],
      [tremendousStuckOrdersJob({ sweep: async () => null }), "*/30 * * * *"],
      [digestJob({ suppressDeadUsers: async () => 0, suppressConsecutiveUnopenedUsers: async () => 0, checkDeliverabilityRates: async () => ({}) }), "0 9 * * 1"],
    ] as const;
    for (const [job, expected] of jobs) {
      expect(job.schedule).toBe(expected);
      expect(cron.validate(job.schedule)).toBe(true);
    }
  });
});

describe("campaign-steps", () => {
  it("runs the due steps, with a lock shorter than the default", async () => {
    const runDueSteps = vi.fn(async () => 2);
    const job = campaignStepsJob({ runDueSteps });
    await job.run(ctx);
    expect(runDueSteps).toHaveBeenCalledOnce();
    expect(job.lockTtlMs).toBe(300_000);
  });
});

describe("tremendous-stuck-orders", () => {
  it("does nothing when the integration is off (sweep returns null)", async () => {
    await expect(tremendousStuckOrdersJob({ sweep: async () => null }).run(ctx)).resolves.toBeUndefined();
  });
  it("passes when everything was corrected, fails when some orders could not be synced", async () => {
    await tremendousStuckOrdersJob({ sweep: async () => ({ checked: 2, corrected: 2, failed: 0, skippedCreating: 0 }) }).run(ctx);
    await expect(
      tremendousStuckOrdersJob({ sweep: async () => ({ checked: 3, corrected: 1, failed: 2, skippedCreating: 0 }) }).run(ctx),
    ).rejects.toThrow("2 of 3");
  });
});

describe("digest", () => {
  it("runs the three steps in order, the unopened one with limit 5", async () => {
    const order: string[] = [];
    const job = digestJob({
      suppressDeadUsers: async () => order.push("dead"),
      suppressConsecutiveUnopenedUsers: async (limit) => order.push(`unopened:${limit}`),
      checkDeliverabilityRates: async () => order.push("rates"),
    });
    await job.run(ctx);
    expect(order).toEqual(["dead", "unopened:5", "rates"]);
  });
  it("keeps going after a failing step, then fails the run naming it", async () => {
    const rates = vi.fn(async () => ({}));
    const job = digestJob({
      suppressDeadUsers: async () => { throw new Error("db down"); },
      suppressConsecutiveUnopenedUsers: async () => 0,
      checkDeliverabilityRates: rates,
    });
    await expect(job.run(ctx)).rejects.toThrow("suppressDeadUsers: db down");
    expect(rates).toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCronJobs } from "./registry";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildCronJobs", () => {
  const names = (env: Record<string, string | undefined>) => buildCronJobs(env).map((job) => job.name);

  it("schedules hot-game-alerts and odds-watchlist only when API_URL is set", () => {
    expect(names({ API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "k" })).toEqual(["hot-game-alerts", "odds-watchlist", "tremendous-stuck-orders"]);
    expect(names({ INTERNAL_API_KEY: "k" })).toEqual(["tremendous-stuck-orders"]);
    expect(names({ API_URL: "  " })).toEqual(["tremendous-stuck-orders"]);
  });

  it("always schedules the Tremendous stuck-order sweep every 30 minutes; a run does nothing while TREMENDOUS_ENABLED is off", async () => {
    const sweep = buildCronJobs({}).find((job) => job.name === "tremendous-stuck-orders");
    expect(sweep?.schedule).toBe("*/30 * * * *");
    const saved = process.env.TREMENDOUS_ENABLED;
    delete process.env.TREMENDOUS_ENABLED;
    try {
      await expect(sweep!.run({ trigger: "schedule" })).resolves.toBeUndefined();
    } finally {
      if (saved !== undefined) process.env.TREMENDOUS_ENABLED = saved;
    }
  });

  it("says why the job is missing", () => {
    buildCronJobs({});
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("hot-game-alerts and odds-watchlist are not scheduled"));
  });

  it("a configured job reads its settings from the same env", async () => {
    for (const job of buildCronJobs({ API_URL: "http://api.internal:8080" }).filter((j) => j.name !== "tremendous-stuck-orders")) {
      await expect(job.run({ trigger: "schedule" })).rejects.toThrow("INTERNAL_API_KEY is not set");
    }
  });
});

describe("queueConsumers", () => {
  it("runs the email and comment-moderation queues", async () => {
    const { queueConsumers } = await import("./registry");
    expect(queueConsumers.map((consumer) => consumer.queue)).toEqual(["email", "comment-moderation"]);
  });
});

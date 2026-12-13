import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCronJobs } from "./registry";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildCronJobs", () => {
  it("schedules hot-game-alerts and odds-watchlist only when API_URL is set", () => {
    expect(buildCronJobs({ API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "k" }).map((job) => job.name)).toEqual(["hot-game-alerts", "odds-watchlist"]);
    expect(buildCronJobs({ INTERNAL_API_KEY: "k" })).toEqual([]);
    expect(buildCronJobs({ API_URL: "  " })).toEqual([]);
  });

  it("says why the job is missing", () => {
    buildCronJobs({});
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("hot-game-alerts and odds-watchlist are not scheduled"));
  });

  it("a configured job reads its settings from the same env", async () => {
    for (const job of buildCronJobs({ API_URL: "http://api.internal:8080" })) {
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

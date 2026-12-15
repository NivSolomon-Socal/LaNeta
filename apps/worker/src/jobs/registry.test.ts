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

  it("always schedules digest (weekly suppression, needs only the database)", () => {
    expect(names({})).toEqual(["digest"]);
    expect(buildCronJobs({}).find((job) => job.name === "digest")?.schedule).toBe("0 9 * * 1");
  });

  it("schedules hot-game-alerts and odds-watchlist only when API_URL is set", () => {
    expect(names({ API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "k" })).toEqual(["digest", "hot-game-alerts", "odds-watchlist"]);
    expect(names({ INTERNAL_API_KEY: "k" })).toEqual(["digest"]);
    expect(names({ API_URL: "  " })).toEqual(["digest"]);
  });

  it("says why the job is missing", () => {
    buildCronJobs({});
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("hot-game-alerts and odds-watchlist are not scheduled"));
  });

  it("a configured job reads its settings from the same env", async () => {
    for (const job of buildCronJobs({ API_URL: "http://api.internal:8080" }).filter((job) => job.name !== "digest")) {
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

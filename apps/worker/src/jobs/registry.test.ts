import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCronJobs, queueConsumers } from "./registry";

const CAMPAIGN_CRONS = ["campaign-steps", "campaign-recovery"];
/** Scheduled whatever the env: the campaign crons and the weekly digest (suppression). */
const ALWAYS = [...CAMPAIGN_CRONS, "digest"];

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildCronJobs", () => {
  const names = (env: Record<string, string | undefined>) => buildCronJobs(env).map((job) => job.name);

  it("always schedules the campaign crons and digest (weekly suppression, needs only the database)", () => {
    expect(names({})).toEqual(ALWAYS);
    expect(buildCronJobs({}).find((job) => job.name === "digest")?.schedule).toBe("0 9 * * 1");
  });

  it("schedules hot-game-alerts and odds-watchlist only when API_URL is set", () => {
    expect(names({ API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "k" })).toEqual([...ALWAYS, "hot-game-alerts", "odds-watchlist"]);
    expect(names({ INTERNAL_API_KEY: "k" })).toEqual(ALWAYS);
    expect(names({ API_URL: "  " })).toEqual(ALWAYS);
  });

  it("campaigns are always scheduled and consumed (every minute, every 10 minutes; start and email queues)", () => {
    const [steps, recovery] = buildCronJobs({});
    expect(steps).toMatchObject({ name: "campaign-steps", schedule: "* * * * *" });
    expect(recovery).toMatchObject({ name: "campaign-recovery", schedule: "*/10 * * * *" });
    expect(queueConsumers.map((c) => c.queue)).toEqual(["email", "campaign-start", "campaign-email", "comment-moderation"]);
  });

  it("says why the job is missing", () => {
    buildCronJobs({});
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("hot-game-alerts and odds-watchlist are not scheduled"));
  });

  it("a configured job reads its settings from the same env", async () => {
    for (const job of buildCronJobs({ API_URL: "http://api.internal:8080" }).filter((j) => !ALWAYS.includes(j.name))) {
      await expect(job.run({ trigger: "schedule" })).rejects.toThrow("INTERNAL_API_KEY is not set");
    }
  });
});

describe("queueConsumers", () => {
  it("runs the email, campaign and comment-moderation queues", async () => {
    const { queueConsumers } = await import("./registry");
    expect(queueConsumers.map((consumer) => consumer.queue)).toEqual(["email", "campaign-start", "campaign-email", "comment-moderation"]);
  });
});

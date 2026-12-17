import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Never send events to the real PostHog project from a developer's shell.
    env: { POSTHOG_API_KEY: "" },
    include: ["src/**/*.test.ts"],
    testTimeout: 15_000,
    // The email queue suite needs the test database too (EmailLog); like the other Redis suites it's skipped without TEST_REDIS_URL.
    globalSetup: process.env.TEST_REDIS_URL ? ["@laneta/db/testing/global-setup"] : [],
    // The database suites share one database; run files one at a time.
    fileParallelism: false,
  },
});

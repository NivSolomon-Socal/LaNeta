import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 15_000,
    // The Redis suites need the test database too (email queue → EmailLog); skipped without TEST_REDIS_URL.
    globalSetup: process.env.TEST_REDIS_URL ? ["@laneta/db/testing/global-setup"] : [],
    // server.test.ts flushes the test Redis; run files one at a time.
    fileParallelism: false,
  },
});

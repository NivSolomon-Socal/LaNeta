import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 15_000,
    // Migrates + seeds laneta_test and points DATABASE_URL at it.
    globalSetup: ["@laneta/db/testing/global-setup"],
    // The handler tests share one database; run files one at a time.
    fileParallelism: false,
  },
});

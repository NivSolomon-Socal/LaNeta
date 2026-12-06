import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globalSetup: ["@laneta/db/testing/global-setup"],
    // Integration tests share one database; run files one at a time.
    fileParallelism: false,
  },
});

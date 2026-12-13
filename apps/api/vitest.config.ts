import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    // Never send events to the real PostHog project from a developer's shell.
    env: { POSTHOG_API_KEY: "" },
    include: ["**/*.test.ts"],
    exclude: ["node_modules", ".next"],
    // Migrates + seeds laneta_test and points DATABASE_URL at it.
    globalSetup: ["@laneta/db/testing/global-setup"],
    // Integration tests share one database; run files one at a time.
    fileParallelism: false,
  },
});

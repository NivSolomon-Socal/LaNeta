import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLocalEnv } from "./env";

const KEY = "LANETA_ENV_TEST_VALUE";

function envFile(content: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "worker-env-")), ".env.local");
  writeFileSync(file, content);
  return file;
}

afterEach(() => {
  delete process.env[KEY];
});

describe("loadLocalEnv", () => {
  it("loads the file outside production", () => {
    expect(loadLocalEnv(envFile(`${KEY}=from-file\n`), { NODE_ENV: "development" })).toBe(true);
    expect(process.env[KEY]).toBe("from-file");
  });

  it("keeps a value already set in the shell", () => {
    process.env[KEY] = "from-shell";
    loadLocalEnv(envFile(`${KEY}=from-file\n`), { NODE_ENV: "development" });
    expect(process.env[KEY]).toBe("from-shell");
  });

  it("never reads the file in production", () => {
    expect(loadLocalEnv(envFile(`${KEY}=from-file\n`), { NODE_ENV: "production" })).toBe(false);
    expect(process.env[KEY]).toBeUndefined();
  });

  it("never reads the file under tests", () => {
    expect(loadLocalEnv(envFile(`${KEY}=from-file\n`), { NODE_ENV: "test" })).toBe(false);
    expect(process.env[KEY]).toBeUndefined();
  });

  it("does nothing when the file doesn't exist", () => {
    expect(loadLocalEnv("/nonexistent/.env.local", { NODE_ENV: "development" })).toBe(false);
  });
});

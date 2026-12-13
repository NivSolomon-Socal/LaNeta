import { describe, expect, it } from "vitest";
import { envSchema, parseEnv } from "../../src/env";

const valid = {
  TELEGRAM_BOT_TOKEN: "x",
  TELEGRAM_WEBHOOK_PATH_SECRET: "a",
  TELEGRAM_WEBHOOK_HEADER_SECRET: "b",
  BOT_PUBLIC_URL: "http://localhost:3003",
  BOT_AREA_SECRET: "longenoughsecret",
  CALIENTE_AFFILIATE_URL: "https://caliente.example",
  WINNER_TRACKING_URL: "https://winner.example",
  LANETA_API_URL: "http://localhost:3000",
};

describe("env schema", () => {
  it("parses a valid env and applies the defaults", () => {
    const env = envSchema.parse({ ...valid, PORT: "3010" });
    expect(env.PORT).toBe(3010);
    expect(env.BOT_MODE).toBe("longpoll");
    expect(env.NODE_ENV).toBe("development");
    expect(env.INTERNAL_API_KEY).toBeUndefined();
  });
  it("rejects a missing TELEGRAM_BOT_TOKEN", () => {
    const { TELEGRAM_BOT_TOKEN: _omit, ...rest } = valid;
    expect(() => envSchema.parse(rest)).toThrow();
  });
  it("does not need BOT_AREA_SECRET", () => {
    const { BOT_AREA_SECRET: _omit, ...rest } = valid;
    expect(envSchema.parse(rest).BOT_AREA_SECRET).toBeUndefined();
  });
  it("rejects a short BOT_AREA_SECRET", () => {
    expect(() => envSchema.parse({ ...valid, BOT_AREA_SECRET: "short" })).toThrow();
  });
  it("rejects a missing LANETA_API_URL", () => {
    const { LANETA_API_URL: _omit, ...rest } = valid;
    expect(() => envSchema.parse(rest)).toThrow();
  });
  it("rejects an unknown BOT_MODE", () => {
    expect(() => envSchema.parse({ ...valid, BOT_MODE: "polling" })).toThrow();
  });
  it("reads an empty value as unset", () => {
    const env = parseEnv({ ...valid, SITE_URL: "", INTERNAL_API_KEY: "", ORGANIC_URL: "", POSTHOG_API_KEY: "" });
    expect(env.SITE_URL).toBe("https://laneta.up.railway.app");
    expect(env.INTERNAL_API_KEY).toBeUndefined();
    expect(env.ORGANIC_URL).toBeUndefined();
  });
  it("still rejects an empty required value", () => {
    expect(() => parseEnv({ ...valid, TELEGRAM_BOT_TOKEN: "" })).toThrow();
  });
});

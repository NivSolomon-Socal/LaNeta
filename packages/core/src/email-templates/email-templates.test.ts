import { afterEach, describe, expect, it, vi } from "vitest";
import { clearOverrideCache, extractVariables, getOverrides, LOGO_ATTACHMENTS, renderForCampaign, renderTemplate } from "./index";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { listRenderers } from "./index";

const db = createPrismaClient(testDatabaseUrl());
// The unique template type this file may overwrite; restored afterwards.
const TYPE = "weekly_digest" as const;

afterEach(async () => {
  vi.unstubAllEnvs();
  await db.emailTemplate.deleteMany({ where: { type: TYPE } });
  await clearOverrideCache(TYPE);
});

describe("renderTemplate / extractVariables", () => {
  it("substitutes escaped values and blanks missing ones", () => {
    expect(renderTemplate("Hi {{ name }} {{missing}}{{empty}}", { name: "<b>A&B</b>", empty: "" })).toBe("Hi &lt;b&gt;A&amp;B&lt;/b&gt; ");
    expect(renderTemplate(null)).toBe("");
  });

  it("throws on a missing required variable", () => {
    expect(() => renderTemplate("{{a}}", {}, { requiredVariables: ["a"] })).toThrow("Missing required template variable: a");
    expect(renderTemplate("{{a}}", { a: 0 }, { requiredVariables: ["a"] })).toBe("0");
  });

  it("lists distinct variables", () => {
    expect(extractVariables("{{a}} {{ b }} {{a}} {{1x}}")).toEqual(["a", "b"]);
    expect(extractVariables(undefined)).toEqual([]);
  });
});

describe("system renderers", () => {
  it("renders rewards_program with literal placeholders", () => {
    expect(listRenderers()).toEqual(["rewards_program"]);
    const out = renderForCampaign("rewards_program");
    expect(out.steps).toHaveLength(1);
    expect(out.html).toContain("{{email}}");
    expect(out.html).toContain("{{unsubscribeUrl}}");
    expect(extractVariables(out.html)).toEqual(expect.arrayContaining(["email", "unsubscribeUrl"]));
    expect(renderTemplate(out.html, { network: "n1", clickId: "c1" })).toContain("var1=n1&amp;var2=c1");
    expect(() => renderForCampaign("nope")).toThrow("No system-template renderer registered for type: nope");
    expect(LOGO_ATTACHMENTS).toEqual([]);
  });
});

describe("getOverrides", () => {
  it("returns the active row's overrides, null when inactive, and caches in the given cache", async () => {
    expect(await getOverrides(TYPE, { db })).toBeNull();
    await clearOverrideCache(TYPE);

    await db.emailTemplate.create({ data: { type: TYPE, name: `t-${TYPE}-${Date.now()}`, subject: "S", introHtml: "<p>i</p>" } });
    const store = new Map<string, unknown>();
    const cache = {
      getJson: async (k: string) => (store.get(k) as never) ?? null,
      setJson: async (k: string, v: unknown) => (store.set(k, v), true),
      del: async (k: string) => store.delete(k),
    };
    const first = await getOverrides(TYPE, { db, cache });
    expect(first).toMatchObject({ subject: "S", introHtml: "<p>i</p>", ctaText: null });
    expect(store.has(`email_template:${TYPE}`)).toBe(true);

    await clearOverrideCache(TYPE, cache);
    expect(store.size).toBe(0);

    await db.emailTemplate.update({ where: { type: TYPE }, data: { isActive: false } });
    expect(await getOverrides(TYPE, { db, cache })).toBeNull();
  });

  it("survives a failing cache delete and a database error", async () => {
    await expect(clearOverrideCache(TYPE, { del: async () => Promise.reject(new Error("down")) })).resolves.toBeUndefined();
    const broken = { emailTemplate: { findUnique: async () => Promise.reject(new Error("db")) } } as never;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getOverrides("promotion", { db: broken })).toBeNull();
  });
});

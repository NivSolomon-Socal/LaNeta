import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
}));

import Home from "./page";

const visit = (q: Record<string, string>) => Home({ searchParams: Promise.resolve(q) });

describe("app root", () => {
  it("keeps the affiliate params when redirecting to sign-in", async () => {
    await expect(visit({ var1: "caliente", var2: "abc123", area: "REF9" }))
      .rejects.toThrow("REDIRECT:/sign-in?var1=caliente&var2=abc123&area=REF9");
  });

  it("keeps a click id that arrives alone", async () => {
    await expect(visit({ var2: "abc123" })).rejects.toThrow("REDIRECT:/sign-in?var2=abc123");
  });

  it("keeps the referral code with them", async () => {
    await expect(visit({ ref: "ABC", var1: "caliente", utm_source: "x" }))
      .rejects.toThrow("REDIRECT:/sign-in?ref=ABC&var1=caliente");
  });

  it("redirects to plain sign-in without them", async () => {
    await expect(visit({ utm_source: "x" })).rejects.toThrow(/^REDIRECT:\/sign-in$/);
  });
});

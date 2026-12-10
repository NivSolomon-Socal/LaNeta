import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAffiliateUrl, fetchClickFallback } from "../../src/lib/affiliate";

describe("buildAffiliateUrl", () => {
  it("adds var1 (network), var2 (clickId) and area", () => {
    const url = new URL(buildAffiliateUrl({ base: "https://caliente.example/x", clickId: "c", network: "n", area: "tg" }));
    expect(url.searchParams.get("var1")).toBe("n");
    expect(url.searchParams.get("var2")).toBe("c");
    expect(url.searchParams.get("area")).toBe("tg");
  });
  it("leaves out what is missing and keeps the base's own params", () => {
    expect(buildAffiliateUrl({ base: "https://caliente.example/x?a=1" })).toBe("https://caliente.example/x?a=1");
  });
  it("needs a base", () => expect(() => buildAffiliateUrl({ base: "" })).toThrow("base is required"));
});

describe("fetchClickFallback", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

  it("reads the network and clickId from the redirect", async () => {
    answer('<script>window.location.replace("https://caliente.example/?var1=net&var2=click-9")</script>');
    expect(await fetchClickFallback()).toEqual({ clickId: "click-9", network: "net" });
  });
  it("fails without a redirect", async () => {
    answer("<html></html>");
    await expect(fetchClickFallback()).rejects.toThrow("No redirect URL");
  });
  it("fails when var1 or var2 is missing", async () => {
    answer('window.location.replace("https://caliente.example/?var1=net")');
    await expect(fetchClickFallback()).rejects.toThrow("Missing var1/var2");
  });
  it("fails on an HTTP error", async () => {
    answer("nope", 500);
    await expect(fetchClickFallback()).rejects.toThrow("500");
  });
});

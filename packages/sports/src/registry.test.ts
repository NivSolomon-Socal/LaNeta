import { describe, expect, it, vi } from "vitest";
import { SportsError } from "./errors";
import type { SportsFeed, SportsProvider } from "./provider";
import { createSportsRegistry, parseVendors, SportsConfigError } from "./registry";

const body = { success: true as const };
const feed: SportsFeed = {
  sports: async () => body,
  eventsForSport: async () => body,
  eventsForLeague: async () => body,
  marketTypes: async () => body,
  matchMarkets: async () => body,
  eventOdds: async () => body,
};
const provider = (withFeed: boolean): SportsProvider => ({
  topEvents: async () => body,
  eventMarkets: async () => body,
  ...(withFeed ? { feed } : {}),
});

function registry(options: { vendors?: string[]; defaultVendor?: string } = {}) {
  const providerFor = vi.fn((vendor: string) => provider(vendor !== "vendor-b"));
  return { providerFor, registry: createSportsRegistry({ vendors: ["vendor-a", "vendor-b"], providerFor, ...options }) };
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

describe("parseVendors", () => {
  it.each<[string | undefined, string[]]>([
    [undefined, []],
    ["", []],
    [" , ,", []],
    ["vendor-a", ["vendor-a"]],
    [" Vendor-A , vendor_b ,vendor-a,,", ["vendor-a", "vendor_b"]],
  ])("%j → %j", (raw, expected) => {
    expect(parseVendors(raw)).toEqual(expected);
  });

  it.each(["a b", "a/b", "-lead", "x".repeat(33), "ünï"])("rejects %j", (raw) => {
    expect(() => parseVendors(raw)).toThrow(SportsConfigError);
  });
});

describe("createSportsRegistry", () => {
  it("rejects an empty vendor list", () => {
    expect(() => createSportsRegistry({ vendors: [], providerFor: () => provider(true) })).toThrow("No sports vendors configured");
  });

  it("rejects a default vendor that isn't listed", () => {
    expect(() => registry({ defaultVendor: "vendor-z" })).toThrow('Default vendor "vendor-z" is not one of: vendor-a, vendor-b');
  });

  it("defaults to the first vendor, or the configured one", () => {
    expect(registry().registry.defaultVendor).toBe("vendor-a");
    expect(registry({ defaultVendor: " Vendor-B " }).registry.defaultVendor).toBe("vendor-b");
  });

  it("resolves the default vendor when none (or a blank one) is given", () => {
    const { registry: r, providerFor } = registry({ defaultVendor: "vendor-b" });
    r.provider();
    r.provider(null);
    r.provider("  ");
    expect(providerFor.mock.calls).toEqual([["vendor-b"]]);
  });

  it("matches vendors case-insensitively and builds each provider once", () => {
    const { registry: r, providerFor } = registry();
    const first = r.provider("VENDOR-A");
    expect(r.provider("vendor-a")).toBe(first);
    expect(r.provider("vendor-b")).not.toBe(first);
    expect(providerFor.mock.calls).toEqual([["vendor-a"], ["vendor-b"]]);
  });

  it("400 for an unknown vendor, listing the configured ones (provider not built)", () => {
    const { registry: r, providerFor } = registry();
    const error = thrown(() => r.provider("other"));
    expect(error).toBeInstanceOf(SportsError);
    expect(error).toMatchObject({ status: 400, message: 'Unknown vendor "other". Allowed values: vendor-a, vendor-b' });
    expect(providerFor).not.toHaveBeenCalled();
  });

  it("caps the echoed vendor id", () => {
    const error = thrown(() => registry().registry.provider("x".repeat(100))) as SportsError;
    expect(error.message).toContain(`"${"x".repeat(32)}"`);
    expect(error.message).not.toContain("x".repeat(33));
  });

  it("feed: the provider's feed, or 501 when it has none", () => {
    const { registry: r } = registry();
    expect(r.feed("vendor-a")).toBe(feed);
    expect(thrown(() => r.feed("vendor-b"))).toMatchObject({ status: 501, message: 'This endpoint is not available for vendor "vendor-b"' });
    expect(thrown(() => r.feed("other"))).toMatchObject({ status: 400 });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cn, formatOdds, getBestOdds, getRelativeTime } from "@/lib/utils";

describe("cn", () => {
  it("joins classes and lets the later Tailwind class win", () => {
    expect(cn("px-2", false && "hidden", "px-4")).toBe("px-4");
  });
});

describe("formatOdds", () => {
  it("formats decimal odds with 2 decimals", () => {
    expect(formatOdds(2.5)).toBe("2.50");
  });

  it("formats American odds for favourites and underdogs", () => {
    expect(formatOdds(2.5, "american")).toBe("+150");
    expect(formatOdds(1.5, "american")).toBe("-200");
  });

  it("formats fractional odds in lowest terms", () => {
    expect(formatOdds(2.5, "fractional")).toBe("3/2");
  });
});

describe("getRelativeTime", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  it("says live for a game that has started", () => {
    expect(getRelativeTime(new Date(now.getTime() - 60_000))).toBe("En vivo");
  });

  it("counts minutes, hours and days ahead", () => {
    expect(getRelativeTime(new Date(now.getTime() + 30 * 60_000))).toBe("En 30 min");
    expect(getRelativeTime(new Date(now.getTime() + 5 * 3_600_000))).toBe("En 5h");
    expect(getRelativeTime(new Date(now.getTime() + 3 * 86_400_000))).toBe("En 3d");
  });
});

describe("getBestOdds", () => {
  it("returns the provider with the highest odds", () => {
    expect(getBestOdds({ a: 1.8, b: 2.1, c: 1.95 })).toEqual({ provider: "b", value: 2.1 });
  });

  it("returns null when there are no odds", () => {
    expect(getBestOdds({})).toBeNull();
  });
});

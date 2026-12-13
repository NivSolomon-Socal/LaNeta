import { describe, expect, it } from "vitest";
import { normalizeTimeZone } from "./timezone";

describe("normalizeTimeZone", () => {
  it.each([
    ["America/Mexico_City", "America/Mexico_City"],
    ["america/mexico_city", "America/Mexico_City"],
    ["EUROPE/MADRID", "Europe/Madrid"],
    ["europe/bucharest", "Europe/Bucharest"],
  ])("%s -> %s", (input, canonical) => expect(normalizeTimeZone(input)).toBe(canonical));

  it("UTC in any case is one name", () => {
    expect(normalizeTimeZone("utc")).toBe(normalizeTimeZone("UTC"));
    expect(normalizeTimeZone("Utc")).toBe(normalizeTimeZone("UTC"));
  });

  it.each(["Nowhere/City", "", "Mars", "../etc", "UTC+99"])("%j is not a time zone", (input) => expect(normalizeTimeZone(input)).toBeNull());
});

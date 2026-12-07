import { describe, expect, it } from "vitest";
import { parsePaging, validateFeedback, validateReferralBody } from "./validation";

describe("validateReferralBody", () => {
  it.each([undefined, null, {}, { code: 5 }, { code: "   " }])("rejects %j", (body) => {
    expect(validateReferralBody(body)).toEqual({ ok: false, error: "Referral code is required" });
  });
  it("accepts a code", () => {
    expect(validateReferralBody({ code: "ab12cd34" })).toEqual({ ok: true, data: { code: "ab12cd34" } });
  });
});

describe("validateFeedback", () => {
  const min = { ok: false, error: "Feedback must be at least 10 characters" };
  it.each([undefined, {}, { text: 42 }, { text: "   short   " }])("too short: %j", (body) => {
    expect(validateFeedback(body)).toEqual(min);
  });
  it("too long: over 2000 characters as sent", () => {
    expect(validateFeedback({ text: "x".repeat(2001) })).toEqual({ ok: false, error: "Feedback must be at most 2000 characters" });
  });
  it.each([0, 6, 2.5, "5"])("rejects rating %j", (rating) => {
    expect(validateFeedback({ text: "great app, thanks", rating })).toEqual({ ok: false, error: "Rating must be a whole number from 1 to 5" });
  });
  it("trims the text and allows no rating", () => {
    expect(validateFeedback({ text: "  great app, thanks  " })).toEqual({ ok: true, data: { text: "great app, thanks", rating: null } });
    expect(validateFeedback({ text: "great app, thanks", rating: 5 })).toEqual({ ok: true, data: { text: "great app, thanks", rating: 5 } });
  });
});

describe("parsePaging", () => {
  const p = (q: string) => parsePaging(new URLSearchParams(q));
  it("defaults to page 1, 20 per page", () => expect(p("")).toEqual({ page: 1, limit: 20 }));
  it("caps the limit at 50", () => expect(p("page=3&limit=500")).toEqual({ page: 3, limit: 50 }));
  it.each(["page=0&limit=0", "page=-1&limit=-5", "page=abc&limit=1.5"])("falls back to defaults for %s", (q) => {
    expect(p(q)).toEqual({ page: 1, limit: 20 });
  });
});

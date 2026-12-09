import { describe, expect, it } from "vitest";
import {
  parsePaging,
  validateFeedback,
  validatePostSubmission,
  validateReferralBody,
  validateSocialFollow,
  validateTelegramJoin,
} from "./validation";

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

describe("validateSocialFollow", () => {
  it.each([undefined, {}, { platform: "myspace", username: "x" }, { platform: 1, username: "x" }])("invalid platform: %j", (body) => {
    expect(validateSocialFollow(body)).toEqual({ ok: false, error: "Invalid platform" });
  });
  it.each([{ platform: "tiktok" }, { platform: "tiktok", username: "   " }, { platform: "tiktok", username: 7 }])("no username: %j", (body) => {
    expect(validateSocialFollow(body)).toEqual({ ok: false, error: "Username is required" });
  });
  it("caps the trimmed username at 100 characters", () => {
    expect(validateSocialFollow({ platform: "youtube", username: ` ${"a".repeat(100)} ` }).ok).toBe(true);
    expect(validateSocialFollow({ platform: "youtube", username: "a".repeat(101) })).toEqual({
      ok: false,
      error: "Username must be at most 100 characters",
    });
  });
  it("trims the username", () => {
    expect(validateSocialFollow({ platform: "instagram", username: "  @laneta  " })).toEqual({
      ok: true,
      data: { platform: "instagram", username: "@laneta" },
    });
  });
});

describe("validateTelegramJoin", () => {
  it.each([undefined, null, {}, { username: null }])("no username is stored as empty: %j", (body) => {
    expect(validateTelegramJoin(body)).toEqual({ ok: true, data: { username: "" } });
  });
  it.each([{ username: 5 }, { username: ["a"] }, { username: {} }])("400 for a non-string: %j", (body) => {
    expect(validateTelegramJoin(body)).toEqual({ ok: false, error: "Username must be a string" });
  });
  it("trims and caps at 100 characters", () => {
    expect(validateTelegramJoin({ username: "  @fan  " })).toEqual({ ok: true, data: { username: "@fan" } });
    expect(validateTelegramJoin({ username: "a".repeat(101) })).toEqual({ ok: false, error: "Username must be at most 100 characters" });
  });
});

describe("validatePostSubmission", () => {
  const none = { ok: false, error: "At least one social network URL is required" };
  it.each([undefined, null, "text", {}, { instagramUrl: "", tiktokUrl: null }, { otherUrl: "https://x.com/p" }])("no URLs: %j", (body) => {
    expect(validatePostSubmission(body)).toEqual(none);
  });
  it.each([
    [{ instagramUrl: "not a url" }, "instagramUrl"],
    [{ tiktokUrl: "ftp://example.com/v" }, "tiktokUrl"],
    [{ youtubeUrl: "   " }, "youtubeUrl"],
    [{ twitterUrl: 42 }, "twitterUrl"],
    [{ facebookUrl: "javascript:alert(1)" }, "facebookUrl"],
  ])("invalid URL: %j", (body, field) => {
    expect(validatePostSubmission(body)).toEqual({ ok: false, error: `Invalid URL for ${field}` });
  });
  it("reports the first bad field in field order", () => {
    expect(validatePostSubmission({ youtubeUrl: "bad", instagramUrl: "bad" })).toEqual({ ok: false, error: "Invalid URL for instagramUrl" });
  });
  it("caps each URL at 2048 characters", () => {
    const base = "https://example.com/";
    expect(validatePostSubmission({ tiktokUrl: base + "a".repeat(2048 - base.length) }).ok).toBe(true);
    expect(validatePostSubmission({ tiktokUrl: base + "a".repeat(2049 - base.length) })).toEqual({
      ok: false,
      error: "URL for tiktokUrl must be at most 2048 characters",
    });
  });
  it("keeps only the sent fields, trimmed", () => {
    expect(validatePostSubmission({ instagramUrl: " https://instagram.com/p/1 ", tiktokUrl: "", extra: "x" })).toEqual({
      ok: true,
      data: { instagramUrl: "https://instagram.com/p/1" },
    });
  });
});

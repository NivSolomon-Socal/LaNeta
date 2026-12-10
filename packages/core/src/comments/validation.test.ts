import { describe, expect, it } from "vitest";
import {
  CURSOR_ERROR,
  isCommentId,
  parsePageQuery,
  parseSort,
  REASON_ERROR,
  REQUIRED_ERROR,
  TOO_LONG_ERROR,
  validateCreateComment,
  validateReport,
} from "./validation";

const ID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

describe("validateCreateComment", () => {
  it("trims content and fills optional event fields", () => {
    expect(validateCreateComment({ eventId: "ev1", content: "  ¡Vamos!  " })).toEqual({
      ok: true,
      data: { eventId: "ev1", content: "¡Vamos!", parentId: null, eventName: "", eventLeague: "", eventDate: null },
    });
  });

  it("keeps parentId and event details", () => {
    const result = validateCreateComment({
      eventId: "ev1",
      content: "hi",
      parentId: ID,
      eventName: "América vs Chivas",
      eventLeague: "Liga MX",
      eventDate: "2026-12-10T02:00:00Z",
    });
    expect(result).toMatchObject({
      ok: true,
      data: { parentId: ID, eventName: "América vs Chivas", eventLeague: "Liga MX", eventDate: new Date("2026-12-10T02:00:00Z") },
    });
  });

  it("refuses a parentId that isn't a string; null or empty means top-level", () => {
    expect(validateCreateComment({ eventId: "e", content: "hi", parentId: 123 })).toEqual({
      ok: false,
      error: "parentId must be a comment id",
    });
    expect(validateCreateComment({ eventId: "e", content: "hi", parentId: {} }).ok).toBe(false);
    expect(validateCreateComment({ eventId: "e", content: "hi", parentId: null })).toMatchObject({ data: { parentId: null } });
    expect(validateCreateComment({ eventId: "e", content: "hi", parentId: "" })).toMatchObject({ data: { parentId: null } });
  });

  it("stores an unparseable eventDate as null", () => {
    expect(validateCreateComment({ eventId: "ev1", content: "hi", eventDate: "soon" })).toMatchObject({
      ok: true,
      data: { eventDate: null },
    });
  });

  it.each([
    [undefined],
    [null],
    [[]],
    [{}],
    [{ eventId: "ev1" }],
    [{ content: "hi" }],
    [{ eventId: "", content: "hi" }],
    [{ eventId: "ev1", content: "   " }],
    [{ eventId: 5, content: "hi" }],
    [{ eventId: "ev1", content: 5 }],
  ])("refuses %j", (body) => {
    expect(validateCreateComment(body)).toEqual({ ok: false, error: REQUIRED_ERROR });
  });

  it("limits eventId to 128 characters and cuts event name and league to 200", () => {
    expect(validateCreateComment({ eventId: "e".repeat(128), content: "hi" }).ok).toBe(true);
    expect(validateCreateComment({ eventId: "e".repeat(129), content: "hi" })).toEqual({
      ok: false,
      error: "eventId must be 128 characters or less",
    });
    expect(validateCreateComment({ eventId: "e", content: "hi", eventName: "n".repeat(300), eventLeague: "l".repeat(300) })).toMatchObject({
      ok: true,
      data: { eventName: "n".repeat(200), eventLeague: "l".repeat(200) },
    });
  });

  it("allows 500 characters after trimming, refuses 501", () => {
    expect(validateCreateComment({ eventId: "e", content: ` ${"a".repeat(500)} ` }).ok).toBe(true);
    expect(validateCreateComment({ eventId: "e", content: "a".repeat(501) })).toEqual({ ok: false, error: TOO_LONG_ERROR });
  });
});

describe("validateReport", () => {
  it("accepts every reason and cuts details to 300 characters", () => {
    expect(validateReport({ reason: "spam", details: "x".repeat(400) })).toEqual({
      ok: true,
      data: { reason: "spam", details: "x".repeat(300) },
    });
    for (const reason of ["harassment", "hate_speech", "misinformation", "other"]) {
      expect(validateReport({ reason })).toEqual({ ok: true, data: { reason, details: null } });
    }
  });

  it("treats empty or non-string details as none", () => {
    expect(validateReport({ reason: "other", details: "" })).toMatchObject({ data: { details: null } });
    expect(validateReport({ reason: "other", details: 7 })).toMatchObject({ data: { details: null } });
  });

  it.each([[undefined], [{}], [{ reason: "rude" }], [{ reason: 1 }]])("refuses %j", (body) => {
    expect(validateReport(body)).toEqual({ ok: false, error: REASON_ERROR });
  });
});

describe("parsePageQuery", () => {
  const q = (query: string) => parsePageQuery(new URLSearchParams(query));

  it("defaults to 20 with no cursor", () => {
    expect(q("")).toEqual({ ok: true, data: { cursor: null, limit: 20 } });
  });

  it("caps the limit at 50 and replaces invalid ones with 20", () => {
    expect(q("limit=10")).toMatchObject({ data: { limit: 10 } });
    expect(q("limit=500")).toMatchObject({ data: { limit: 50 } });
    expect(q("limit=abc")).toMatchObject({ data: { limit: 20 } });
    expect(q("limit=0")).toMatchObject({ data: { limit: 20 } });
    expect(q("limit=-3")).toMatchObject({ data: { limit: 20 } });
  });

  it("accepts a comment id as cursor and refuses anything else", () => {
    expect(q(`cursor=${ID}`)).toMatchObject({ data: { cursor: ID } });
    expect(q("cursor=nope")).toEqual({ ok: false, error: CURSOR_ERROR });
  });
});

describe("parseSort / isCommentId", () => {
  it("only 'top' sorts by likes", () => {
    expect(parseSort(new URLSearchParams("sort=top"))).toBe("top");
    expect(parseSort(new URLSearchParams("sort=whatever"))).toBe("newest");
    expect(parseSort(new URLSearchParams())).toBe("newest");
  });

  it("recognises uuids", () => {
    expect(isCommentId(ID)).toBe(true);
    expect(isCommentId("123")).toBe(false);
  });
});

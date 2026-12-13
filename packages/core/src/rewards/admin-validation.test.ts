import { describe, expect, it } from "vitest";
import {
  parseAdminPage,
  parseClaimListQuery,
  MAX_BONUS_POINTS,
  validateBonus,
  validatePostReview,
  validateSocialReview,
  validateStationCreate,
  validateStationUpdate,
  validateTaskUpdate,
} from "./admin-validation";

describe("validateTaskUpdate", () => {
  it("accepts maxPerUser 0 (the task can't be earned any more), as laneta-server did", () => {
    expect(validateTaskUpdate({ maxPerUser: 0 })).toEqual({ ok: true, data: { maxPerUser: 0 } });
  });
  it("keeps only the fields sent, parsing numeric strings as the admin app may send them", () => {
    expect(validateTaskUpdate({ points: "0.25", maxPerUser: null, cooldownHours: "24", isActive: false, rules: "" })).toEqual({
      ok: true,
      data: { points: 0.25, maxPerUser: null, cooldownHours: 24, isActive: false, rules: null },
    });
    expect(validateTaskUpdate({})).toEqual({ ok: true, data: {} });
  });
  it.each([
    [{ points: "abc" }, "points must be a number from 0 up to 1000000"],
    [{ points: -1 }, "points must be a number from 0 up to 1000000"],
    [{ maxPerUser: -1 }, "maxPerUser must be a whole number of at least 0"],
    [{ cooldownHours: 1.5 }, "cooldownHours must be a whole number of at least 0"],
    [{ isActive: "yes" }, "isActive must be true or false"],
    [{ name: "  " }, "name must be a non-empty string"],
    [{ sortOrder: -2 }, "sortOrder must be a whole number of at least 0"],
  ])("400 for %j", (body, error) => expect(validateTaskUpdate(body)).toEqual({ ok: false, error }));
});

describe("stations", () => {
  it("create: name and pointsRequired required (laneta-server's message), defaults for the rest", () => {
    expect(validateStationCreate({ pointsRequired: 100 })).toEqual({ ok: false, error: "name and pointsRequired are required" });
    expect(validateStationCreate({ name: "Gold" })).toEqual({ ok: false, error: "name and pointsRequired are required" });
    expect(validateStationCreate({ name: " Gold ", pointsRequired: "2500" })).toEqual({
      ok: true,
      data: { name: "Gold", pointsRequired: 2500, description: "", prizeName: "", sortOrder: 0 },
    });
  });
  it("update: positive points, prizeDetails an object", () => {
    expect(validateStationUpdate({ pointsRequired: 0 })).toEqual({ ok: false, error: "pointsRequired must be a number above 0 up to 1000000" });
    expect(validateStationUpdate({ prizeDetails: "x" })).toEqual({ ok: false, error: "prizeDetails must be an object" });
    expect(validateStationUpdate({ prizeDetails: { brand: "Amazon" }, isActive: true })).toEqual({
      ok: true,
      data: { prizeDetails: { brand: "Amazon" }, isActive: true },
    });
  });
});

describe("validateBonus", () => {
  const required = { ok: false, error: "userId and positive points are required" };
  it.each([{}, { userId: "u1" }, { userId: "u1", points: 0 }, { userId: "u1", points: -5 }, { points: 5 }, { userId: "u1", points: "x" }])(
    "400 for %j",
    (body) => expect(validateBonus(body)).toEqual(required),
  );
  it("rounds to 2 decimals; the description is trimmed, and \"Admin bonus\" when empty (laneta-server)", () => {
    expect(validateBonus({ userId: "u1", points: "10.456", description: "  Outage  " })).toEqual({
      ok: true,
      data: { userId: "u1", points: 10.46, description: "Outage", idempotencyKey: null },
    });
    for (const description of [undefined, null, "", "   "]) {
      expect(validateBonus({ userId: "u1", points: 5, description })).toEqual({ ok: true, data: { userId: "u1", points: 5, description: "Admin bonus", idempotencyKey: null } });
    }
    expect(validateBonus({ userId: "u1", points: 5, description: 7 })).toEqual({ ok: false, error: "description must be a non-empty string" });
    expect(validateBonus({ userId: "u1", points: 5, description: "x".repeat(501) })).toEqual({ ok: false, error: "description must be at most 500 characters" });
  });
  it("at most 10,000 points per bonus", () => {
    expect(validateBonus({ userId: "u1", points: MAX_BONUS_POINTS, description: "x" })).toMatchObject({ ok: true });
    expect(validateBonus({ userId: "u1", points: MAX_BONUS_POINTS + 0.01, description: "x" })).toEqual({ ok: false, error: "points must be at most 10000 per bonus" });
  });
  it("idempotency key: from the header or the body, the header first; 1-100 letters, digits or _ . : -", () => {
    const body = { userId: "u1", points: 5, description: "x" };
    expect(validateBonus({ ...body, idempotencyKey: "from-body" })).toMatchObject({ ok: true, data: { idempotencyKey: "from-body" } });
    expect(validateBonus({ ...body, idempotencyKey: "from-body" }, "from-header")).toMatchObject({ ok: true, data: { idempotencyKey: "from-header" } });
    expect(validateBonus(body, "")).toMatchObject({ ok: true, data: { idempotencyKey: null } });
    for (const bad of ["a b", "x".repeat(101), "é", 5]) {
      expect(validateBonus({ ...body, idempotencyKey: bad })).toEqual({ ok: false, error: "Idempotency-Key must be 1-100 letters, digits or _ . : -" });
    }
  });
});

describe("reviews", () => {
  it("social: verified or rejected only", () => {
    expect(validateSocialReview({ status: "pending" })).toEqual({ ok: false, error: "Status must be verified or rejected" });
    expect(validateSocialReview({ status: "verified" })).toEqual({ ok: true, data: { status: "verified" } });
  });
  it("post: approved or rejected; notes optional, at most 2000 characters", () => {
    expect(validatePostReview({ status: "verified" })).toEqual({ ok: false, error: "Status must be approved or rejected" });
    expect(validatePostReview({ status: "approved" })).toEqual({ ok: true, data: { status: "approved", adminNotes: null } });
    expect(validatePostReview({ status: "rejected", adminNotes: "x".repeat(2001) })).toEqual({ ok: false, error: "adminNotes must be at most 2000 characters" });
  });
});

describe("paging and claim queries", () => {
  it("page defaults and caps at 200", () => {
    expect(parseAdminPage(new URLSearchParams(""))).toEqual({ page: 1, limit: 20 });
    expect(parseAdminPage(new URLSearchParams("page=3&limit=999"))).toEqual({ page: 3, limit: 200 });
    expect(parseAdminPage(new URLSearchParams("page=abc&limit=0"))).toEqual({ page: 1, limit: 20 });
  });
  it("claims: default claimed, unknown statuses dropped, bad dates ignored, sort fields allow-listed", () => {
    expect(parseClaimListQuery(new URLSearchParams(""))).toEqual({ statuses: ["claimed"], sortBy: "claimedAt", sortDir: "asc", page: 1, limit: 20 });
    const q = parseClaimListQuery(new URLSearchParams("status=fulfilled,bogus&from=nope&to=2026-02-01&sortBy=userId&sortDir=desc&stationId=s1"));
    expect(q).toMatchObject({ statuses: ["fulfilled"], stationId: "s1", claimedAt: { lte: new Date("2026-02-01") }, sortBy: "claimedAt", sortDir: "desc" });
  });
});

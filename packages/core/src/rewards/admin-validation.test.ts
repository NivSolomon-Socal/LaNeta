import { describe, expect, it } from "vitest";
import {
  parseAdminPage,
  parseClaimListQuery,
  validateBonus,
  validatePostReview,
  validateSocialReview,
  validateStationCreate,
  validateStationUpdate,
  validateTaskUpdate,
} from "./admin-validation";

describe("validateTaskUpdate", () => {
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
    [{ maxPerUser: 0 }, "maxPerUser must be a whole number of at least 1"],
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
  it("rounds to 2 decimals and defaults the description", () => {
    expect(validateBonus({ userId: "u1", points: "10.456" })).toEqual({ ok: true, data: { userId: "u1", points: 10.46, description: "Admin bonus" } });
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

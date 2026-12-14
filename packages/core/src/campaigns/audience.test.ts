import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getSegmentUserIds } from "../admin/engagement";
import { buildFilterWhere, engagementSegmentWhere, previewAudience, resolveAudience, resolveStepAudience, validateAudienceConfig, validateStepFilter } from "./audience";
import { createFixture, db } from "./test-support";

const fx = createFixture();
beforeAll(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
});
afterEach(() => fx.cleanup());
afterAll(() => db.$disconnect());

describe("validateAudienceConfig", () => {
  it("keeps laneta-server's messages", () => {
    expect(validateAudienceConfig("segment", { segment: "active" })).toBeNull();
    expect(validateAudienceConfig("segment", { segment: "all_subscribers" })).toBeNull();
    expect(validateAudienceConfig("segment", { segment: "dead" })).toBe("Invalid segment: dead");
    expect(validateAudienceConfig("segment", {})).toBe("Invalid segment: undefined");
    expect(validateAudienceConfig("filter", {})).toBeNull();
    expect(validateAudienceConfig("filter", { filter: "x" })).toBe("filter must be an object");
    expect(validateAudienceConfig("email_list", {})).toBe("email_list requires at least one address");
    expect(validateAudienceConfig("email_list", { emails: ["a@b.co", "bad", 4] })).toBe("Invalid email addresses: bad, 4");
    expect(validateAudienceConfig("email_list", { emails: ["a@b.co"] })).toBeNull();
    expect(validateAudienceConfig("nope", {})).toBe("Unknown audienceType: nope");
  });

  it("validateStepFilter checks the types of known keys", () => {
    expect(validateStepFilter({})).toBeNull();
    expect(validateStepFilter(null)).toBeNull();
    expect(validateStepFilter([])).toBe("audienceFilter must be an object");
    expect(validateStepFilter({ language: 3 })).toBe("language must be a string");
    expect(validateStepFilter({ hasClickId: "yes" })).toBe("hasClickId must be a boolean");
    expect(validateStepFilter({ createdAfterDays: "3" })).toBe("createdAfterDays must be a number of days from 0 to 36500");
    // A huge or negative count would be an invalid date (500).
    expect(validateStepFilter({ createdAfterDays: 1e20 })).toBe("createdAfterDays must be a number of days from 0 to 36500");
    expect(validateStepFilter({ lastSignedInBeforeDays: -1 })).toBe("lastSignedInBeforeDays must be a number of days from 0 to 36500");
    expect(validateStepFilter({ createdAfterDays: 30 })).toBeNull();
    expect(validateStepFilter({ existingAccountsHasAny: [1, 2] })).toBe("existingAccountsHasAny must be an array of strings");
    expect(validateStepFilter({ network: 5 })).toBe("network must be a string");
    expect(validateStepFilter({ roleIn: "admin" })).toBe("roleIn must be an array of strings");
    expect(validateStepFilter({ unknownKey: 1 })).toBeNull();
  });
});

describe("buildFilterWhere", () => {
  it("always excludes banned and deleted users and requires marketing consent (alerts and promotions), whatever the filter says", () => {
    const where = buildFilterWhere({});
    expect(where).toMatchObject({ isBanned: false, status: "ACTIVE", preferences: { is: { alerts: true, promotions: true } } });
    expect(buildFilterWhere({ alertsEnabled: false, promotionsEnabled: false }).preferences).toEqual({ is: { alerts: true, promotions: true } });
  });

  it("turns day filters into cutoffs from `now`", () => {
    const now = Date.UTC(2026, 0, 31);
    const where = buildFilterWhere({ createdAfterDays: 10, createdBeforeDays: 2, lastSignedInAfterDays: 1 }, now);
    expect(where.createdAt).toEqual({ gt: new Date(now - 10 * 86_400_000), lt: new Date(now - 2 * 86_400_000) });
    expect(where.lastSignedInAt).toEqual({ gt: new Date(now - 86_400_000) });
  });

  it("referredBy __any__ means has one; hasClickId false means none", () => {
    expect(buildFilterWhere({ referredBy: "__any__" }).referredBy).toEqual({ not: null });
    expect(buildFilterWhere({ referredBy: "CODE" }).referredBy).toBe("CODE");
    expect(buildFilterWhere({ hasClickId: false }).clickId).toBeNull();
  });
});

describe("resolveAudience", () => {
  it("filter: only matching, opted-in, active, unbanned users", async () => {
    const ok = await fx.makeUser();
    await fx.makeUser({ isBanned: true });
    await fx.makeUser({ alerts: false });
    await fx.makeUser({ promotions: false });
    await fx.makeUser({ status: "DELETED" });
    await fx.makeUser({ network: "other-network" });

    const out = await resolveAudience("filter", { filter: { network: fx.token } }, db);
    expect(out.map((r) => r.email)).toEqual([ok.email]);
    expect(out[0]).toMatchObject({ id: ok.id, firstName: "Ana" });

    // alertsEnabled:false no longer lets opted-out users in
    expect(await resolveAudience("filter", { filter: { network: fx.token, alertsEnabled: false } }, db)).toHaveLength(1);
  });

  it("filter: createdAfterDays and language", async () => {
    await fx.makeUser({ createdAt: new Date(Date.now() - 30 * 86_400_000) });
    const fresh = await fx.makeUser();
    const out = await resolveAudience("filter", { filter: { network: fx.token, createdAfterDays: 5 } }, db);
    expect(out.map((r) => r.id)).toEqual([fresh.id]);
    expect(await resolveAudience("filter", { filter: { network: fx.token, language: "english" } }, db)).toEqual([]);
    expect(await resolveAudience("filter", { filter: { network: fx.token, language: "spanish" } }, db)).toHaveLength(2);
  });

  it("segment all_subscribers: every active, unbanned, opted-in user", async () => {
    const ok = await fx.makeUser();
    const banned = await fx.makeUser({ isBanned: true });
    const optedOut = await fx.makeUser({ alerts: false });
    const ids = (await resolveAudience("segment", { segment: "all_subscribers" }, db)).map((r) => r.id);
    expect(ids).toContain(ok.id);
    expect(ids).not.toContain(banned.id);
    expect(ids).not.toContain(optedOut.id);
  });

  it("segment active: a user with no emails is active", async () => {
    const u = await fx.makeUser();
    const ids = (await resolveAudience("segment", { segment: "active" }, db)).map((r) => r.id);
    expect(ids).toContain(u.id);
  });

  it("email_list: only users with an account who accept marketing, case-insensitive; the bypass options are refused", async () => {
    const a = await fx.makeUser();
    const optedOut = await fx.makeUser({ alerts: false });
    const noPromo = await fx.makeUser({ promotions: false });
    const emails = [a.email.toUpperCase(), optedOut.email, noPromo.email, `ghost-${fx.token}@example.com`];

    expect((await resolveAudience("email_list", { emails }, db)).map((r) => r.id)).toEqual([a.id]);
    expect(validateAudienceConfig("email_list", { emails, respectOptOuts: false })).toBe("respectOptOuts:false is not supported: users who unsubscribed are never emailed");
    expect(validateAudienceConfig("email_list", { emails, allowUnregistered: true })).toBe("allowUnregistered is not supported: every recipient needs an account");
    // a campaign saved before keeps sending only to those allowed
    expect((await resolveAudience("email_list", { emails, respectOptOuts: false, allowUnregistered: true }, db)).map((r) => r.id)).toEqual([a.id]);
  });

  it("filter values outside their enums are refused instead of failing the query", () => {
    expect(validateStepFilter({ roleIn: ["admin", "boss"] })).toMatch(/^roleIn has unknown values: boss/);
    expect(validateStepFilter({ subscriptionType: "gold" })).toMatch(/^subscriptionType must be one of/);
    expect(validateAudienceConfig("filter", { filter: { signupMethodIn: ["fax"] } })).toMatch(/^signupMethodIn has unknown values: fax/);
  });

  it("email_list never includes a deleted or banned user, even with respectOptOuts false", async () => {
    const deleted = await fx.makeUser({ status: "DELETED" });
    const banned = await fx.makeUser({ isBanned: true });
    const out = await resolveAudience("email_list", { emails: [deleted.email, banned.email], respectOptOuts: false }, db);
    expect(out).toEqual([]);
  });

  it("unknown type resolves to nobody", async () => {
    expect(await resolveAudience("nope", {}, db)).toEqual([]);
  });
});

describe("previewAudience", () => {
  it("count and a sample of 10; an invalid config answers count 0 with the error", async () => {
    for (let i = 0; i < 12; i++) await fx.makeUser();
    const preview = await previewAudience("filter", { filter: { network: fx.token } }, db);
    expect(preview.count).toBe(12);
    expect(preview.sample).toHaveLength(10);
    expect(preview.sample[0]).toMatchObject({ firstName: "Ana" });

    expect(await previewAudience("segment", { segment: "x" }, db)).toEqual({ count: 0, sample: [], error: "Invalid segment: x" });
  });
});

describe("resolveStepAudience", () => {
  it("narrows the campaign's audience with the step filter; null for an unknown campaign", async () => {
    const { admin } = await fx.makeAdmin();
    const a = await fx.makeUser({ network: fx.token });
    const b = await fx.makeUser({ network: "narrow" });
    const campaign = await db.campaign.create({
      data: {
        name: "c", subject: "s", html: "h", audienceType: "email_list", createdById: admin.id,
        audienceConfig: { emails: [a.email, b.email] },
      },
    });
    expect((await resolveStepAudience(campaign.id, {}, db))?.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
    expect((await resolveStepAudience(campaign.id, { network: "narrow" }, db))?.map((r) => r.id)).toEqual([b.id]);
    expect(await resolveStepAudience("00000000-0000-0000-0000-000000000000", {}, db)).toBeNull();
  });
});

describe("engagementSegmentWhere", () => {
  it("puts each user in the same segment as the admin's engagement classification (no list of ids)", async () => {
    const day = 86_400_000;
    const now = Date.now();
    const log = (userId: string, ageDays: number, extra: object = {}) =>
      db.emailLog.create({ data: { userId, subject: "s", status: "delivered", createdAt: new Date(now - ageDays * day), ...extra } });
    const noEmails = await fx.makeUser();
    const opened = await fx.makeUser();
    await log(opened.id, 2, { openedAt: new Date(now - 1 * day) });
    const clicked = await fx.makeUser();
    await log(clicked.id, 2, { clickedAt: new Date(now - 2 * day) });
    const cooling = await fx.makeUser();
    await log(cooling.id, 1, { deliveredAt: new Date(now - 1 * day) });
    await log(cooling.id, 5, { deliveredAt: new Date(now - 5 * day), openedAt: new Date(now - 5 * day) }); // opened, but not lately
    const dead = await fx.makeUser();
    await log(dead.id, 5, { deliveredAt: new Date(now - 5 * day) });
    const oldOnly = await fx.makeUser(); // only emails older than 7 days: "active"
    await log(oldOnly.id, 10, { deliveredAt: new Date(now - 10 * day) });
    const mine = [noEmails, opened, clicked, cooling, dead, oldOnly].map((u) => u.id);

    const classified = await getSegmentUserIds(db);
    for (const segment of ["active", "cooling", "dead"] as const) {
      const viaFilter = await db.user.findMany({ where: { AND: [engagementSegmentWhere(segment, now), { id: { in: mine } }] }, select: { id: true } });
      expect(viaFilter.map((u) => u.id).sort()).toEqual(classified[segment].filter((id) => mine.includes(id)).sort());
    }
    expect(classified.active.filter((id) => mine.includes(id)).sort()).toEqual([noEmails.id, opened.id, clicked.id, oldOnly.id].sort());
    expect(classified.cooling.filter((id) => mine.includes(id))).toEqual([cooling.id]);
    expect(classified.dead.filter((id) => mine.includes(id))).toEqual([dead.id]);
  });
});

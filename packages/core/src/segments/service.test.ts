import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { auditFor, createFixture, db } from "../campaigns/test-support";
import {
  archiveSegment,
  createSegment,
  getSegment,
  listSegments,
  previewSegment,
  refreshSegmentCount,
  segmentsCsv,
  updateSegment,
} from "./service";

const fx = createFixture();
const NOBODY = "00000000-0000-0000-0000-000000000000";

beforeAll(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
});
afterEach(() => fx.cleanup());
afterAll(() => db.$disconnect());

const body = (extra: object = {}) => ({
  name: `Seg ${fx.token} `,
  description: "d",
  audienceType: "filter",
  audienceConfig: { filter: { network: fx.token } },
  ...extra,
});

async function newSegment(extra: object = {}, withCount = false) {
  const { actor } = await fx.makeAdmin();
  const result = await createSegment(actor, body(extra), { withCount }, db);
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return { actor, segment: result.segment };
}

describe("createSegment", () => {
  it("creates, trims the name, audits (admin, ip)", async () => {
    const { actor, segment } = await newSegment();
    expect(segment).toMatchObject({ name: `Seg ${fx.token}`, description: "d", audienceType: "filter", cachedCount: null, cachedAt: null, isArchived: false, createdById: actor.adminId });
    expect((await auditFor(segment.id))[0]).toMatchObject({
      action: "segment.create", targetType: "Segment", adminId: actor.adminId, ipAddress: "203.0.113.9",
      details: { name: segment.name, audienceType: "filter" },
    });
  });

  it("with the count it caches the audience size", async () => {
    await fx.makeUser();
    await fx.makeUser();
    const { segment } = await newSegment({}, true);
    expect(segment.cachedCount).toBe(2);
    expect(segment.cachedAt).toBeInstanceOf(Date);
  });

  it("from-config style: custom audit action", async () => {
    const { actor } = await fx.makeAdmin();
    const r = await createSegment(actor, body({ name: `FC ${fx.token}` }), { withCount: true, action: "segment.create_from_config" }, db);
    if (r.status !== "ok") throw new Error("setup");
    expect((await auditFor(r.segment.id))[0]).toMatchObject({ action: "segment.create_from_config" });
    expect(r.segment.cachedCount).toBe(0);
  });

  it("validation messages and duplicate names", async () => {
    const { actor } = await fx.makeAdmin();
    const cases: [object, string][] = [
      [{ name: " " }, "name is required"],
      [{ audienceType: undefined }, "audienceType is required"],
      [{ audienceType: "all" }, "audienceType must be segment, filter, or email_list"],
      [{ audienceType: "segment", audienceConfig: { segment: "dead" } }, "Invalid segment: dead"],
      [{ audienceType: "email_list", audienceConfig: { emails: ["bad"] } }, "Invalid email addresses: bad"],
    ];
    for (const [extra, error] of cases) expect(await createSegment(actor, body(extra), { withCount: false }, db)).toEqual({ status: "invalid", error });

    const first = await createSegment(actor, body(), { withCount: false }, db);
    expect(first.status).toBe("ok");
    expect(await createSegment(actor, body(), { withCount: false }, db)).toEqual({ status: "name_taken", error: "A segment with that name already exists" });
    expect(await createSegment({ adminId: null, ipAddress: null }, body({ name: "other" }), { withCount: false }, db)).toEqual({ status: "no_admin" });
    // the failed duplicate left no audit row
    expect(await db.auditLog.count({ where: { action: "segment.create", adminId: actor.adminId } })).toBe(1);
  });
});

describe("read, update, archive", () => {
  it("getSegment includes the creator; null when unknown", async () => {
    const { segment } = await newSegment();
    expect((await getSegment(segment.id, db))!.createdBy).toHaveProperty("email");
    expect(await getSegment(NOBODY, db)).toBeNull();
  });

  it("updateSegment edits fields, clears the cached count when the audience changes, audits the fields", async () => {
    const { actor, segment } = await newSegment({}, true);
    expect(segment.cachedCount).not.toBeNull();

    const renamed = await updateSegment(actor, segment.id, { name: " Renamed ", description: null }, db);
    expect(renamed).toMatchObject({ status: "ok", segment: { name: "Renamed", description: null, cachedCount: 0 } });

    const changed = await updateSegment(actor, segment.id, { audienceConfig: { filter: { network: "x" } } }, db);
    expect(changed).toMatchObject({ status: "ok", segment: { cachedCount: null, cachedAt: null } });
    expect((await auditFor(segment.id)).at(-1)).toMatchObject({ action: "segment.update", details: { fields: ["audienceConfig", "cachedCount", "cachedAt"] } });
  });

  it("updateSegment errors", async () => {
    const { actor, segment } = await newSegment();
    expect(await updateSegment(actor, NOBODY, {}, db)).toEqual({ status: "not_found" });
    expect(await updateSegment(actor, segment.id, { name: "  " }, db)).toEqual({ status: "invalid", error: "name must not be empty" });
    expect(await updateSegment(actor, segment.id, { audienceType: "segment" }, db)).toEqual({ status: "invalid", error: "Invalid segment: undefined" });
    const other = await createSegment(actor, body({ name: `Other ${fx.token}` }), { withCount: false }, db);
    if (other.status !== "ok") throw new Error("setup");
    expect(await updateSegment(actor, other.segment.id, { name: segment.name }, db)).toEqual({ status: "name_taken", error: "A segment with that name already exists" });
  });

  it("archive hides it from the default list but keeps the row", async () => {
    const { actor, segment } = await newSegment();
    expect(await archiveSegment(actor, NOBODY, db)).toEqual({ status: "not_found" });
    expect(await archiveSegment(actor, segment.id, db)).toEqual({ status: "ok" });
    expect((await getSegment(segment.id, db))!.isArchived).toBe(true);
    expect((await auditFor(segment.id)).at(-1)).toMatchObject({ action: "segment.archive" });

    const q = (s: string) => new URLSearchParams(`search=${fx.token}&${s}`);
    expect((await listSegments(q(""), db)).total).toBe(0);
    expect((await listSegments(q("isArchived=true"), db)).total).toBe(1);
    await updateSegment(actor, segment.id, { isArchived: false }, db);
    expect((await listSegments(q(""), db)).total).toBe(1);
  });
});

describe("listSegments", () => {
  it("filters, sorts (name asc by default), pages and exports CSV", async () => {
    const { actor } = await fx.makeAdmin();
    for (const n of ["B", "A", "C"]) await createSegment(actor, body({ name: `${n} ${fx.token}` }), { withCount: false }, db);
    const q = (s = "") => new URLSearchParams(`search=${fx.token}&${s}`);
    for (const [i, n] of ["B", "A", "C"].entries()) {
      await db.segment.updateMany({ where: { name: `${n} ${fx.token}` }, data: { createdAt: new Date(Date.UTC(2030, 0, 1 + i)) } });
    }

    const byName = await listSegments(q(), db);
    expect(byName).toMatchObject({ page: 1, limit: 50, total: 3, totalPages: 1 });
    expect(byName.items.map((s) => s.name[0])).toEqual(["A", "B", "C"]);
    expect(byName.items[0]!.createdBy).toMatchObject({ id: actor.adminId });
    expect((await listSegments(q("sortBy=name&sortDir=desc&limit=1&page=2"), db)).items.map((s) => s.name[0])).toEqual(["B"]);
    expect((await listSegments(q("limit=500"), db)).limit).toBe(100);
    expect((await listSegments(q("sortBy=createdAt"), db)).items.map((s) => s.name[0])).toEqual(["C", "A", "B"]);

    const csv = segmentsCsv(byName.items).split("\n");
    expect(csv[0]).toBe("id,name,audienceType,cachedCount,cachedAt,createdByEmail,createdAt");
    expect(csv).toHaveLength(4);
  });
});

describe("preview and refresh-count", () => {
  it("preview counts without saving; refresh saves the count", async () => {
    await fx.makeUser();
    await fx.makeUser();
    await fx.makeUser({ alerts: false });
    const { segment } = await newSegment();
    expect(await previewSegment(segment.id, db)).toMatchObject({ count: 2 });
    expect((await getSegment(segment.id, db))!.cachedCount).toBeNull();

    const refreshed = await refreshSegmentCount(segment.id, db);
    expect(refreshed).toMatchObject({ cachedCount: 2 });
    expect(refreshed!.cachedAt).toBeInstanceOf(Date);
    expect(await previewSegment(NOBODY, db)).toBeNull();
    expect(await refreshSegmentCount(NOBODY, db)).toBeNull();
  });
});

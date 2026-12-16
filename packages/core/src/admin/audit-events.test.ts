import type { PrismaClient } from "@laneta/db";
import { afterEach, describe, expect, it } from "vitest";
import { noopRealtimeGateway, setRealtimeAdminGateway, type AuditActionEvent } from "../admin-ops/gateway";
import { recordAdminAction, withAuditEvents } from "./audit";

// Only auditLog.create, which recordAdminAction uses.
let n = 0;
const db = {
  auditLog: { create: async () => ({ id: `log${++n}`, createdAt: new Date("2026-12-13T10:00:00Z") }) },
} as unknown as PrismaClient;
const actor = { adminId: "admin1", ipAddress: null };

function recording() {
  const events: AuditActionEvent[] = [];
  setRealtimeAdminGateway({ ...noopRealtimeGateway, emitAuditAction: async (e) => void events.push(e) });
  return events;
}

afterEach(() => setRealtimeAdminGateway());

describe("audit:action from recordAdminAction", () => {
  it("outside withAuditEvents: sent right after the row is written", async () => {
    const events = recording();
    await recordAdminAction(db, actor, { action: "user.ban", targetId: "u1", targetType: "user" });
    expect(events).toEqual([
      { id: expect.stringMatching(/^log/), action: "user.ban", targetType: "user", targetId: "u1", adminId: "admin1", createdAt: new Date("2026-12-13T10:00:00Z") },
    ]);
  });

  it("inside withAuditEvents: held until fn finishes, then sent in order", async () => {
    const events = recording();
    const result = await withAuditEvents(async () => {
      await recordAdminAction(db, actor, { action: "a.one" });
      await recordAdminAction(db, actor, { action: "a.two" });
      expect(events).toEqual([]); // nothing out while the request (and its transactions) runs
      return "done";
    });
    expect(result).toBe("done");
    expect(events.map((e) => e.action)).toEqual(["a.one", "a.two"]);
  });

  it("dropped when publish(result) is false (an error response)", async () => {
    const events = recording();
    await withAuditEvents(
      async () => {
        await recordAdminAction(db, actor, { action: "a.one" });
        return { ok: false };
      },
      (r) => r.ok,
    );
    expect(events).toEqual([]);
  });

  it("dropped when fn throws (the transaction rolled back); the error still propagates", async () => {
    const events = recording();
    await expect(
      withAuditEvents(async () => {
        await recordAdminAction(db, actor, { action: "a.one" });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(events).toEqual([]);
  });

  it("a failing gateway never fails the request", async () => {
    setRealtimeAdminGateway({ ...noopRealtimeGateway, emitAuditAction: async () => { throw new Error("redis down"); } });
    await expect(withAuditEvents(async () => { await recordAdminAction(db, actor, { action: "a.one" }); return 1; })).resolves.toBe(1);
    await expect(recordAdminAction(db, actor, { action: "a.two" })).resolves.toBeUndefined();
  });

  it("concurrent requests keep their own events", async () => {
    const events = recording();
    const slow = withAuditEvents(async () => {
      await recordAdminAction(db, actor, { action: "slow" });
      await new Promise((r) => setTimeout(r, 20));
      return { ok: false };
    }, (r) => r.ok);
    const fast = withAuditEvents(async () => {
      await recordAdminAction(db, actor, { action: "fast" });
      return { ok: true };
    }, (r) => r.ok);
    await Promise.all([slow, fast]);
    expect(events.map((e) => e.action)).toEqual(["fast"]);
  });
});

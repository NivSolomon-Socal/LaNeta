import { prisma } from "@laneta/db";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { adminAuditWriter } from "@/lib/admin";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

// adminAuditWriter: the AuditLog writer the rewards and Tremendous admin routes
// are wired to (laneta-server's logAdminAction): admin id, client IP, action, target.

const req = (ip: string) => new Request("http://localhost/api/admin/rewards/x", { headers: { "x-real-ip": ip } });

let adminIds: string[] = [];
afterEach(async () => {
  await testDb.auditLog.deleteMany({ where: { adminId: { in: adminIds } } });
  adminIds = [];
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("adminAuditWriter", () => {
  it("writes one row with the admin, the client IP and the action", async () => {
    const admin = await createTestUser({ role: "admin" });
    adminIds.push(admin.id);
    await adminAuditWriter(req("203.0.113.9"), admin.id)(prisma, {
      action: "rewards.bonus",
      targetId: "user-1",
      targetType: "User",
      details: { points: 50 },
    });
    const rows = await testDb.auditLog.findMany({ where: { adminId: admin.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "rewards.bonus", targetId: "user-1", targetType: "User", ipAddress: "203.0.113.9", details: { points: 50 },
    });
  });

  it("writes inside the given transaction, so a rolled-back change leaves no row", async () => {
    const admin = await createTestUser({ role: "admin" });
    adminIds.push(admin.id);
    const write = adminAuditWriter(req("203.0.113.10"), admin.id);
    await expect(
      prisma.$transaction(async (tx) => {
        await write(tx, { action: "rewards.station.delete", targetId: "s-1", targetType: "RewardStation" });
        throw new Error("change failed");
      }),
    ).rejects.toThrow("change failed");
    expect(await testDb.auditLog.count({ where: { adminId: admin.id } })).toBe(0);
  });
});

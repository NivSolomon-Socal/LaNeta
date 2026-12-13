import { randomUUID } from "node:crypto";
import { createPrismaClient, type Role } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import type { AdminActor } from "../admin/audit";

// Shared setup of the campaign and segment tests: one client, users tagged with the
// test's token, and cleanup of everything they own (a campaign or segment blocks
// deleting its creator, so those go first).

export const db = createPrismaClient(testDatabaseUrl());

export function createFixture() {
  const clerkIds: string[] = [];
  const token = `t${randomUUID().slice(0, 8)}`;

  async function makeUser(
    data: { role?: Role; isBanned?: boolean; network?: string; alerts?: boolean; promotions?: boolean; firstName?: string; status?: "ACTIVE" | "DELETED"; createdAt?: Date } = {},
  ) {
    const clerkId = `user_test_${randomUUID()}`;
    clerkIds.push(clerkId);
    return db.user.create({
      data: {
        clerkId,
        email: `${token}-${clerkId}@example.com`.toLowerCase(),
        firstName: data.firstName ?? "Ana",
        role: data.role ?? "user",
        isBanned: data.isBanned ?? false,
        network: data.network ?? token,
        ...(data.status && { status: data.status }),
        ...(data.createdAt && { createdAt: data.createdAt }),
        preferences: { create: { alerts: data.alerts ?? true, promotions: data.promotions ?? true } },
      },
    });
  }

  async function makeAdmin() {
    const admin = await makeUser({ role: "admin", network: `admin-${token}` });
    const actor: AdminActor = { adminId: admin.id, ipAddress: "203.0.113.9" };
    return { admin, actor };
  }

  async function cleanup() {
    const users = await db.user.findMany({ where: { clerkId: { in: clerkIds } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await db.auditLog.deleteMany({ where: { OR: [{ adminId: { in: ids } }, { targetId: { in: ids } }] } });
    await db.campaign.deleteMany({ where: { createdById: { in: ids } } });
    await db.segment.deleteMany({ where: { createdById: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    clerkIds.length = 0;
  }

  return { token, makeUser, makeAdmin, cleanup };
}

/** Audit rows written for these target ids. */
export const auditFor = (...targetIds: string[]) => db.auditLog.findMany({ where: { targetId: { in: targetIds } }, orderBy: { createdAt: "asc" } });

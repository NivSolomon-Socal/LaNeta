import type { RewardsAudit } from "./admin";

/** Who did it. adminId is the signed-in admin; ipAddress is null when the request carried no valid IP. */
export interface RewardsAuditActor {
  adminId: string | null;
  ipAddress: string | null;
}

/**
 * The audit writer for the admin rewards routes: one AuditLog row per action, written
 * in the change's own transaction so both commit (or roll back) together. Same table and
 * columns as admin-core's recordAdminAction, so the admin audit log shows these rows.
 */
export function auditLogWriter(actor: RewardsAuditActor): RewardsAudit {
  return async (tx, { action, targetId, targetType, details }) => {
    await tx.auditLog.create({
      data: {
        adminId: actor.adminId,
        action,
        targetId: targetId ?? null,
        targetType: targetType ?? null,
        ...(details !== undefined && { details }),
        ipAddress: actor.ipAddress,
      },
    });
  };
}

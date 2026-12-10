import { randomUUID } from "node:crypto";
import { prisma, Prisma, type CampaignRecipientStatus, type CampaignStatus, type CampaignStepStatus, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { getEmailConfig } from "../email/config";
import { resolveStepAudience, type AudienceRecipient } from "./audience";
import { getCampaignDispatcher, type CampaignEmailJob } from "./dispatcher";
import { buildParamsSnapshot, getVariableDefaults } from "./params";
import { renderTemplate } from "./templates";

// Campaign and step state machine, rewritten from laneta-server
// services/email/campaignService.js (createStepRecipients, enqueueStep, sendStepNow,
// cancelStep, cancelCampaign, rollUpCampaignStatus, propagateStepCompletion,
// recordRecipientResult, stats).
//
// Delivery goes through the CampaignDispatcher (./dispatcher.ts). The legacy
// single-step functions (createRecipients, enqueueCampaign) are not ported: every
// campaign has a step 1 and /send goes through it, as laneta-server's routes did.

const CHUNK_SIZE_RECIPIENTS = 1000;
const CHUNK_SIZE_ENQUEUE = 100;

type Db = PrismaClient | Prisma.TransactionClient;

export const TERMINAL_STEP_STATUSES: readonly CampaignStepStatus[] = ["sent", "failed", "canceled"];
const OPEN_STEP_STATUSES: CampaignStepStatus[] = ["draft", "waiting", "scheduled", "sending"];

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * The step's recipients as CampaignRecipient rows (status pending, params frozen),
 * 1000 at a time. Idempotent on (campaignStepId, email). Sets step.totalRecipients to
 * the number created by this call. Returns that number; null when the step is missing.
 */
export async function createStepRecipients(
  stepId: string,
  recipients: AudienceRecipient[],
  db: PrismaClient = prisma,
): Promise<number | null> {
  const step = await db.campaignStep.findUnique({
    where: { id: stepId },
    select: { id: true, campaignId: true, variables: true, staticParams: true },
  });
  if (!step) return null;

  const variableDefaults = getVariableDefaults(step.variables);
  const staticParams = asObject(step.staticParams);
  let created = 0;
  for (let i = 0; i < recipients.length; i += CHUNK_SIZE_RECIPIENTS) {
    const result = await db.campaignRecipient.createMany({
      data: recipients.slice(i, i + CHUNK_SIZE_RECIPIENTS).map((recipient) => ({
        campaignId: step.campaignId,
        campaignStepId: step.id,
        userId: recipient.id,
        email: recipient.email,
        paramsSnapshot: buildParamsSnapshot({ recipient, staticParams, variableDefaults }) as Prisma.InputJsonObject,
        status: "pending" as const,
      })),
      skipDuplicates: true,
    });
    created += result.count;
  }
  await db.campaignStep.update({ where: { id: step.id }, data: { totalRecipients: created } });
  return created;
}

/**
 * Renders a step's pending recipients, writes their EmailLog rows (status queued),
 * moves them to "queued" and hands the jobs to the dispatcher, 100 at a time. A
 * recipient whose template fails to render becomes "failed" ("render: ...").
 * The step must be "sending". Sets step.queuedCount; returns how many were enqueued.
 * Not-found and wrong-status come back as a result, not a throw.
 */
export async function enqueueStep(
  stepId: string,
  db: PrismaClient = prisma,
): Promise<{ status: "ok"; enqueued: number } | { status: "not_found" } | { status: "bad_status"; current: CampaignStepStatus }> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId } });
  if (!step) return { status: "not_found" };
  if (step.status !== "sending") return { status: "bad_status", current: step.status };

  const dispatcher = getCampaignDispatcher();
  const defaultFrom = getEmailConfig().from;
  const from = step.fromEmail ? `${step.fromName || "LA NETA"} <${step.fromEmail}>` : defaultFrom;
  let enqueued = 0;
  let cursor: string | null = null;

  for (;;) {
    const batch: { id: string; userId: string | null; email: string; paramsSnapshot: unknown }[] = await db.campaignRecipient.findMany({
      where: { campaignStepId: stepId, status: "pending" },
      orderBy: { id: "asc" },
      take: CHUNK_SIZE_ENQUEUE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (batch.length === 0) break;
    cursor = batch[batch.length - 1]!.id;

    const jobs: CampaignEmailJob[] = [];
    const logs: Prisma.EmailLogCreateManyInput[] = [];
    const links: { recipientId: string; emailLogId: string }[] = [];
    const unlinked: string[] = [];
    const renderFailures: { id: string; errorMessage: string }[] = [];

    for (const recipient of batch) {
      const params = asObject(recipient.paramsSnapshot);
      let html: string;
      let subject: string;
      try {
        html = renderTemplate(step.html, params);
        subject = renderTemplate(step.subject, params);
      } catch (error) {
        renderFailures.push({ id: recipient.id, errorMessage: `render: ${error instanceof Error ? error.message : String(error)}` });
        continue;
      }
      // EmailLog.userId is required, so an address without an account (email_list with
      // allowUnregistered) gets no EmailLog row: its job has emailLogId null and the
      // recipient row is the only record of the send.
      const emailLogId = recipient.userId ? randomUUID() : null;
      if (emailLogId) {
        logs.push({
          id: emailLogId,
          userId: recipient.userId!,
          campaignId: step.campaignId,
          campaignStepId: step.id,
          subject,
          recipient: recipient.email,
          status: "queued",
        });
        links.push({ recipientId: recipient.id, emailLogId });
      } else {
        unlinked.push(recipient.id);
      }
      jobs.push({
        emailLogId,
        campaignId: step.campaignId,
        campaignStepId: step.id,
        campaignRecipientId: recipient.id,
        to: recipient.email,
        from,
        subject,
        html,
        headers: emailLogId ? { "X-Entity-Ref-ID": emailLogId } : {},
        tags: [
          { name: "campaign_id", value: step.campaignId },
          { name: "campaign_step_id", value: step.id },
          ...(emailLogId ? [{ name: "email_log_id", value: emailLogId }] : []),
        ],
      });
    }

    if (logs.length > 0) {
      await db.emailLog.createMany({ data: logs });
      const tuples = links.map((l) => Prisma.sql`(${l.recipientId}, ${l.emailLogId})`);
      await db.$executeRaw`
        UPDATE "CampaignRecipient" AS cr
        SET "emailLogId" = v.email_log_id,
            "status" = 'queued'::"CampaignRecipientStatus",
            "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(tuples)}) AS v(id, email_log_id)
        WHERE cr.id = v.id
      `;
    }
    if (unlinked.length > 0) {
      await db.campaignRecipient.updateMany({ where: { id: { in: unlinked } }, data: { status: "queued" } });
    }
    for (const failure of renderFailures) {
      await db.campaignRecipient.update({ where: { id: failure.id }, data: { status: "failed", errorMessage: failure.errorMessage } });
    }
    if (jobs.length > 0) {
      await dispatcher.enqueueRecipients(jobs);
      enqueued += jobs.length;
    }
  }

  await db.campaignStep.update({ where: { id: stepId }, data: { queuedCount: enqueued } });
  return { status: "ok", enqueued };
}

/**
 * The campaign's status from its steps: all finished -> sent (one or more sent),
 * canceled (all canceled) or failed; any sending -> sending; any scheduled or waiting
 * -> scheduled; else draft. Sets completedAt / startedAt the first time they apply.
 * Idempotent; null when the campaign has no steps.
 */
export async function rollUpCampaignStatus(campaignId: string, db: Db = prisma): Promise<CampaignStatus | null> {
  const steps = await db.campaignStep.findMany({ where: { campaignId }, select: { status: true } });
  if (steps.length === 0) return null;

  const allTerminal = steps.every((s) => TERMINAL_STEP_STATUSES.includes(s.status));
  const anySending = steps.some((s) => s.status === "sending");
  const anyPending = steps.some((s) => s.status === "scheduled" || s.status === "waiting");

  let next: CampaignStatus;
  if (allTerminal) {
    next = steps.some((s) => s.status === "sent") ? "sent" : steps.every((s) => s.status === "canceled") ? "canceled" : "failed";
  } else if (anySending) next = "sending";
  else if (anyPending) next = "scheduled";
  else next = "draft";

  const current = await db.campaign.findUnique({ where: { id: campaignId }, select: { status: true, completedAt: true, startedAt: true } });
  if (!current || current.status === next) return next;

  const data: Prisma.CampaignUpdateInput = { status: next };
  if ((next === "sent" || next === "failed" || next === "canceled") && !current.completedAt) data.completedAt = new Date();
  if (next === "sending" && !current.startedAt) data.startedAt = new Date();
  await db.campaign.update({ where: { id: campaignId }, data });
  return next;
}

/**
 * A step that was "sent" releases its relative children still "waiting": they become
 * "scheduled" at completedAt + offsetMinutes. Returns how many. Only success fires the
 * chain (a failed or canceled parent leaves them waiting for an admin).
 */
export async function propagateStepCompletion(stepId: string, db: Db = prisma): Promise<number> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId } });
  if (!step || step.status !== "sent" || !step.completedAt) return 0;
  const children = await db.campaignStep.findMany({
    where: { offsetFromStepId: stepId, status: "waiting" },
    select: { id: true, offsetMinutes: true },
  });
  let flipped = 0;
  for (const child of children) {
    const runAt = new Date(step.completedAt.getTime() + (child.offsetMinutes ?? 0) * 60_000);
    const result = await db.campaignStep.updateMany({
      where: { id: child.id, status: "waiting" },
      data: { status: "scheduled", scheduledFor: runAt },
    });
    flipped += result.count;
  }
  return flipped;
}

/**
 * When the step runs: scheduledFor for absolute steps; for relative ones the parent's
 * completedAt + offsetMinutes, or null while the parent isn't "sent" (or has no offset).
 * Null when the step doesn't exist.
 */
export async function computeStepScheduledFor(stepId: string, db: Db = prisma): Promise<Date | null> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId } });
  if (!step) return null;
  if (step.triggerType === "absolute") return step.scheduledFor;
  if (!step.offsetFromStepId || step.offsetMinutes == null) return null;
  const parent = await db.campaignStep.findUnique({ where: { id: step.offsetFromStepId }, select: { status: true, completedAt: true } });
  if (!parent || parent.status !== "sent" || !parent.completedAt) return null;
  return new Date(parent.completedAt.getTime() + step.offsetMinutes * 60_000);
}

export interface SendAudit {
  actor: AdminActor;
  action: string;
  targetId: string;
  targetType: string;
  details: (result: { created: number; enqueued: number }) => Prisma.InputJsonValue;
}

export type SendStepResult =
  | { status: "ok"; created: number; enqueued: number }
  | { status: "not_found" }
  | { status: "bad_status"; current: CampaignStepStatus }
  | { status: "no_recipients" };

/**
 * Fires a step now: claims it (draft or scheduled -> sending, atomically, so the
 * scheduler can't also take it), resolves its audience, creates the recipients and
 * enqueues them. "waiting" steps are refused (their parent hasn't run).
 * No recipients: the step is marked failed (and audited too) and the result says so.
 * The final writes (queuedCount, campaign roll-up, audit row) share one transaction.
 *
 * Note: the claim and the recipient writes are separate commits (a send can be many
 * thousands of rows). If the dispatcher throws, the step stays "sending" and the
 * recipients "queued"; the error propagates.
 */
export async function sendStep(stepId: string, audit: SendAudit, db: PrismaClient = prisma): Promise<SendStepResult> {
  const claim = await db.campaignStep.updateMany({
    where: { id: stepId, status: { in: ["draft", "scheduled"] } },
    data: { status: "sending", startedAt: new Date() },
  });
  if (claim.count === 0) {
    const current = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true } });
    return current ? { status: "bad_status", current: current.status } : { status: "not_found" };
  }

  const step = await db.campaignStep.findUniqueOrThrow({ where: { id: stepId }, select: { campaignId: true, audienceFilter: true } });
  const recipients = (await resolveStepAudience(step.campaignId, step.audienceFilter, db)) ?? [];
  if (recipients.length === 0) {
    await db.$transaction(async (tx) => {
      await tx.campaignStep.update({ where: { id: stepId }, data: { status: "failed", completedAt: new Date() } });
      await rollUpCampaignStatus(step.campaignId, tx);
      await recordAdminAction(tx, audit.actor, {
        action: audit.action,
        targetId: audit.targetId,
        targetType: audit.targetType,
        details: { ...(audit.details({ created: 0, enqueued: 0 }) as object), error: "Audience resolved to 0 recipients" },
      });
    });
    return { status: "no_recipients" };
  }

  const created = (await createStepRecipients(stepId, recipients, db)) ?? 0;
  const enqueue = await enqueueStep(stepId, db);
  const enqueued = enqueue.status === "ok" ? enqueue.enqueued : 0;
  await db.$transaction(async (tx) => {
    await rollUpCampaignStatus(step.campaignId, tx);
    await recordAdminAction(tx, audit.actor, {
      action: audit.action,
      targetId: audit.targetId,
      targetType: audit.targetType,
      details: audit.details({ created, enqueued }),
    });
  });
  return { status: "ok", created, enqueued };
}

/** Pending and queued recipients of a step can no longer be sent. */
async function failOpenRecipients(db: Db, where: Prisma.CampaignRecipientWhereInput, errorMessage: string) {
  await db.campaignRecipient.updateMany({ where: { ...where, status: { in: ["pending", "queued"] } }, data: { status: "failed", errorMessage } });
}

export type CancelResult =
  | { status: "ok"; drained: number }
  | { status: "not_found" }
  | { status: "bad_status"; current: CampaignStepStatus | CampaignStatus };

/**
 * Cancels one step of the campaign (the others are untouched): its pending and
 * queued recipients fail ("Step canceled"), its undelivered jobs are drained, the
 * step becomes "canceled", the campaign status is rolled up. Audited in the same
 * transaction. Allowed in draft, waiting, scheduled, sending.
 */
export async function cancelStep(
  actor: AdminActor,
  campaignId: string,
  stepId: string,
  db: PrismaClient = prisma,
): Promise<CancelResult> {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId }, select: { status: true } });
  if (!step) return { status: "not_found" };
  if (!OPEN_STEP_STATUSES.includes(step.status)) return { status: "bad_status", current: step.status };

  const drained = await getCampaignDispatcher().drain({ stepId });
  await db.$transaction(async (tx) => {
    await failOpenRecipients(tx, { campaignStepId: stepId }, "Step canceled");
    await tx.campaignStep.update({ where: { id: stepId }, data: { status: "canceled", completedAt: new Date() } });
    await rollUpCampaignStatus(campaignId, tx);
    await recordAdminAction(tx, actor, { action: "campaign_step.cancel", targetId: stepId, targetType: "CampaignStep", details: { drained } });
  });
  return { status: "ok", drained };
}

/**
 * Cancels a campaign (draft, scheduled or sending): every open step is canceled,
 * recipients without a step are failed too ("Campaign canceled"), undelivered jobs are
 * drained, the campaign becomes "canceled". One transaction, with the audit row.
 * Jobs a worker already took still send.
 */
export async function cancelCampaign(actor: AdminActor, campaignId: string, db: PrismaClient = prisma): Promise<CancelResult> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
  if (!campaign) return { status: "not_found" };
  if (!["draft", "scheduled", "sending"].includes(campaign.status)) return { status: "bad_status", current: campaign.status };

  const open = await db.campaignStep.findMany({ where: { campaignId, status: { in: OPEN_STEP_STATUSES } }, select: { id: true } });
  const dispatcher = getCampaignDispatcher();
  let drained = 0;
  for (const step of open) drained += await dispatcher.drain({ stepId: step.id });
  drained += await dispatcher.drain({ campaignId });

  await db.$transaction(async (tx) => {
    const now = new Date();
    const ids = open.map((s) => s.id);
    await failOpenRecipients(tx, { campaignStepId: { in: ids } }, "Step canceled");
    await tx.campaignStep.updateMany({ where: { id: { in: ids } }, data: { status: "canceled", completedAt: now } });
    await failOpenRecipients(tx, { campaignId, campaignStepId: null }, "Campaign canceled");
    await tx.campaign.update({ where: { id: campaignId }, data: { status: "canceled", completedAt: now } });
    await recordAdminAction(tx, actor, { action: "campaign.cancel", targetId: campaignId, targetType: "Campaign", details: { drained } });
  });
  return { status: "ok", drained };
}

const COUNTERS = {
  sent: "sentCount",
  delivered: "deliveredCount",
  opened: "openedCount",
  clicked: "clickedCount",
  bounced: "bouncedCount",
  failed: "failedCount",
} as const;

const STATUS_RANK: Record<CampaignRecipientStatus, number> = {
  pending: 0,
  queued: 1,
  sent: 2,
  delivered: 3,
  opened: 4,
  clicked: 5,
  bounced: 6,
  failed: 6,
};

/**
 * For the worker and the Resend webhook: moves the recipient of an EmailLog to
 * `newStatus` (forward only) and bumps the campaign's and step's counters. When
 * a step's recipients are all done it finishes the step (sent if anything went out,
 * else failed), releases its waiting children and rolls the campaign up; a recipient
 * without a step finishes the campaign when none are left. Returns the campaign id,
 * or null when the log has no campaign recipient.
 */
export async function recordRecipientResult(
  emailLogId: string,
  newStatus: keyof typeof COUNTERS,
  errorMessage: string | null = null,
  db: PrismaClient = prisma,
): Promise<string | null> {
  const recipient = await db.campaignRecipient.findUnique({
    where: { emailLogId },
    select: { id: true, campaignId: true, campaignStepId: true, status: true },
  });
  if (!recipient) return null;

  const counter = COUNTERS[newStatus];
  const oldRank = STATUS_RANK[recipient.status];
  const newRank = STATUS_RANK[newStatus];
  const forward = newRank > oldRank;

  await db.$transaction(async (tx) => {
    await tx.campaignRecipient.update({
      where: { id: recipient.id },
      data: { ...(forward && { status: newStatus }), ...(errorMessage && { errorMessage }) },
    });
    if (forward) {
      await tx.campaign.update({ where: { id: recipient.campaignId }, data: { [counter]: { increment: 1 } } });
      if (recipient.campaignStepId) {
        await tx.campaignStep.update({ where: { id: recipient.campaignStepId }, data: { [counter]: { increment: 1 } } });
      }
    }
  });
  if (newRank < 2) return recipient.campaignId;

  if (recipient.campaignStepId) {
    const remaining = await db.campaignRecipient.count({
      where: { campaignStepId: recipient.campaignStepId, status: { in: ["pending", "queued"] } },
    });
    if (remaining === 0) {
      const step = await db.campaignStep.findUnique({
        where: { id: recipient.campaignStepId },
        select: { status: true, sentCount: true, deliveredCount: true, openedCount: true, clickedCount: true },
      });
      if (step?.status === "sending") {
        const anySuccess = step.sentCount + step.deliveredCount + step.openedCount + step.clickedCount > 0;
        await db.campaignStep.update({
          where: { id: recipient.campaignStepId },
          data: { status: anySuccess ? "sent" : "failed", completedAt: new Date() },
        });
        if (anySuccess) await propagateStepCompletion(recipient.campaignStepId, db);
        await rollUpCampaignStatus(recipient.campaignId, db);
      }
    }
    return recipient.campaignId;
  }

  const remaining = await db.campaignRecipient.count({
    where: { campaignId: recipient.campaignId, status: { in: ["pending", "queued"] } },
  });
  if (remaining === 0) {
    await db.campaign.updateMany({ where: { id: recipient.campaignId, status: "sending" }, data: { status: "sent", completedAt: new Date() } });
  }
  return recipient.campaignId;
}

export interface CampaignStats {
  total: number;
  pending: number;
  queued: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  failed: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
}

/** Per-status recipient counts (fresh from the rows, unlike the cached counters) and rates. */
export async function getCampaignStats(campaignId: string, db: Db = prisma): Promise<CampaignStats> {
  const grouped = await db.campaignRecipient.groupBy({ by: ["status"], where: { campaignId }, _count: { _all: true } });
  const stats: CampaignStats = {
    total: 0, pending: 0, queued: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 0,
    deliveryRate: 0, openRate: 0, clickRate: 0,
  };
  for (const row of grouped) {
    stats[row.status] = row._count._all;
    stats.total += row._count._all;
  }
  const reached = stats.delivered + stats.opened + stats.clicked;
  stats.deliveryRate = stats.total ? reached / stats.total : 0;
  stats.openRate = reached ? stats.opened / reached : 0;
  stats.clickRate = reached ? stats.clicked / reached : 0;
  return stats;
}

const STEP_COUNTERS = ["totalRecipients", "queuedCount", "sentCount", "failedCount", "deliveredCount", "bouncedCount", "openedCount", "clickedCount"] as const;

/** Per-step counters in journey order, plus their sum. */
export async function getCampaignStepStats(campaignId: string, db: Db = prisma) {
  const steps = await db.campaignStep.findMany({
    where: { campaignId },
    orderBy: { ordinal: "asc" },
    select: {
      id: true, ordinal: true, name: true, status: true, scheduledFor: true, startedAt: true, completedAt: true,
      totalRecipients: true, queuedCount: true, sentCount: true, failedCount: true,
      deliveredCount: true, bouncedCount: true, openedCount: true, clickedCount: true,
    },
  });
  const aggregate = Object.fromEntries(STEP_COUNTERS.map((key) => [key, steps.reduce((sum, s) => sum + (s[key] || 0), 0)])) as Record<
    (typeof STEP_COUNTERS)[number],
    number
  >;
  return { steps, aggregate };
}

import { randomUUID } from "node:crypto";
import { prisma, Prisma, type CampaignRecipientStatus, type CampaignStatus, type CampaignStepStatus, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { getEmailConfig } from "../email/config";
import { buildUnsubscribeUrl } from "../email/unsubscribe";
import { countStepAudience, forEachAudiencePage, stepAudienceWhere, type AudienceUser } from "./audience";
import { getCampaignDispatcher, type CampaignEmailJob } from "./dispatcher";
import { buildParamsSnapshot, getVariableDefaults } from "./params";
import { formatFrom, renderSubject, renderTemplate } from "./templates";

// Campaign and step state machine, rewritten from laneta-server
// services/email/campaignService.js and services/scheduler/campaignScheduler.js.
//
// How a step is sent:
// 1. sendStep (API: send, send-now) or runDueSteps (scheduler cron) claims it
//    (draft/scheduled -> sending, one conditional update) and queues its fan-out job.
// 2. runStepFanOut (worker, `campaign-start` queue) creates the recipients page by page,
//    then enqueueStep renders them, writes their EmailLog rows and queues one email job
//    each (`campaign-email` queue).
// 3. The worker sends each email; recordRecipientResult records "sent"/"failed", the
//    Resend webhook records delivered/opened/clicked/bounced.
// 4. finishStepIfDone ends the step once nobody is pending or queued: "sent" releases
//    the steps that follow it, "failed" cancels them; the campaign status is rolled up.
// 5. recoverStuckCampaigns (worker cron) re-queues what a crash left behind.
//
// Every status change is a conditional update ("only if it is still X"), so an admin
// edit, a cancel, the scheduler and the worker can't undo each other's work.
//
// Changed from laneta-server: the send no longer runs in the HTTP request; a step that
// sends nothing (empty audience, every render failing, step 2+ hitting the old
// campaign-wide unique) ends instead of staying "sending" forever; steps that follow a
// failed or canceled step are canceled instead of waiting forever; counters are a funnel
// (an "opened" recipient also counts as sent and delivered) and can't double count.

const CHUNK_SIZE_RECIPIENTS = 1000;
const CHUNK_SIZE_ENQUEUE = 100;
/** Steps the scheduler starts per tick (laneta-server: 25). */
export const DUE_STEPS_PER_TICK = 25;

type Db = PrismaClient | Prisma.TransactionClient;

export const TERMINAL_STEP_STATUSES: readonly CampaignStepStatus[] = ["sent", "failed", "canceled"];
const OPEN_STEP_STATUSES: CampaignStepStatus[] = ["draft", "waiting", "scheduled", "sending"];

// Row locks are always taken in one order, campaign -> step -> recipients, so a result,
// a cancel and a fan-out batch on the same step can't deadlock each other.
//
// FOR NO KEY UPDATE, not FOR UPDATE: inserting an EmailLog or a recipient takes a KEY
// SHARE lock on the campaign and step rows it points to (foreign keys), and FOR UPDATE
// would block those inserts. NO KEY UPDATE still serializes every status and counter
// change (a plain UPDATE takes the same lock).

/** Locks the campaign row until the transaction ends. */
async function lockCampaign(tx: Db, campaignId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR NO KEY UPDATE`;
}

/** Locks the step row until the transaction ends; its status, or null when it is gone. */
async function lockStep(tx: Db, stepId: string): Promise<CampaignStepStatus | null> {
  const rows = await tx.$queryRaw<{ status: CampaignStepStatus }[]>`SELECT status FROM "CampaignStep" WHERE id = ${stepId} FOR NO KEY UPDATE`;
  return rows[0]?.status ?? null;
}

/** Locks the step row until the transaction ends; true while it is "sending". */
async function lockStepIfSending(tx: Db, stepId: string): Promise<boolean> {
  return (await lockStep(tx, stepId)) === "sending";
}

/** Cancels touch every open recipient of a step or campaign (100k+ rows): more than Prisma's default 5 s. */
const CANCEL_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The step's sender: its own fromEmail (validated on save) or the default EMAIL_FROM. */
export function stepFrom(step: { fromName: string | null; fromEmail: string | null }): string {
  return step.fromEmail ? formatFrom(step.fromName, step.fromEmail) : getEmailConfig().from;
}

// ---------------------------------------------------------------------------
// Recipients and email jobs
// ---------------------------------------------------------------------------

/**
 * Adds these users as the step's recipients (status pending, params frozen). Safe to
 * repeat: an address already on the step is skipped. Returns how many were added;
 * null when the step is missing.
 */
export async function createStepRecipients(stepId: string, users: AudienceUser[], db: PrismaClient = prisma): Promise<number | null> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId }, select: { id: true, campaignId: true, variables: true, staticParams: true } });
  if (!step) return null;
  const variableDefaults = getVariableDefaults(step.variables);
  const staticParams = asObject(step.staticParams);
  let created = 0;
  for (let i = 0; i < users.length; i += CHUNK_SIZE_RECIPIENTS) {
    const result = await db.campaignRecipient.createMany({
      data: users.slice(i, i + CHUNK_SIZE_RECIPIENTS).map((user) => ({
        campaignId: step.campaignId,
        campaignStepId: step.id,
        userId: user.id,
        email: user.email,
        paramsSnapshot: buildParamsSnapshot({ recipient: user, staticParams, variableDefaults }) as Prisma.InputJsonObject,
        status: "pending" as const,
      })),
      skipDuplicates: true,
    });
    created += result.count;
  }
  return created;
}

type StepForJobs = { id: string; campaignId: string; subject: string; html: string; fromName: string | null; fromEmail: string | null };
type RecipientForJob = { id: string; userId: string | null; email: string; paramsSnapshot: unknown };

/** The rendered email of one recipient; throws when its template can't be rendered. */
function buildEmailJob(step: StepForJobs, recipient: RecipientForJob, emailLogId: string, from: string): CampaignEmailJob {
  const params = asObject(recipient.paramsSnapshot);
  const unsubscribeUrl = recipient.userId ? buildUnsubscribeUrl(recipient.userId) : null;
  return {
    emailLogId,
    campaignId: step.campaignId,
    campaignStepId: step.id,
    campaignRecipientId: recipient.id,
    to: recipient.email,
    from,
    subject: renderSubject(step.subject, params),
    html: renderTemplate(step.html, params),
    headers: {
      "X-Entity-Ref-ID": emailLogId,
      // One-click unsubscribe (RFC 8058), as the hot-game alerts do; Gmail and Yahoo require it for bulk mail.
      ...(unsubscribeUrl && { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }),
    },
    tags: [
      { name: "category", value: "campaign" },
      { name: "campaign_id", value: step.campaignId },
      { name: "campaign_step_id", value: step.id },
      { name: "email_log_id", value: emailLogId },
    ],
  };
}

/**
 * Renders the step's pending recipients, writes their EmailLog rows (queued), moves
 * them to "queued" and queues one email job each, 100 at a time. Stops as soon as the
 * step is no longer "sending" (canceled): only rows still "pending" are moved, so a
 * cancel can't be undone. A recipient whose template fails to render becomes "failed".
 * Adds to step.queuedCount; returns how many were queued.
 */
export async function enqueueStep(
  stepId: string,
  db: PrismaClient = prisma,
): Promise<{ status: "ok"; enqueued: number } | { status: "not_found" } | { status: "bad_status"; current: CampaignStepStatus }> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId } });
  if (!step) return { status: "not_found" };
  if (step.status !== "sending") return { status: "bad_status", current: step.status };

  const dispatcher = getCampaignDispatcher();
  const from = stepFrom(step);
  let enqueued = 0;

  for (;;) {
    const current = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true } });
    if (current?.status !== "sending") break;
    const batch = await db.campaignRecipient.findMany({
      where: { campaignStepId: stepId, status: "pending" },
      select: { id: true, userId: true, email: true, paramsSnapshot: true },
      orderBy: { id: "asc" },
      take: CHUNK_SIZE_ENQUEUE,
    });
    if (batch.length === 0) break;

    const jobs = new Map<string, CampaignEmailJob>();
    const renderFailures: { id: string; errorMessage: string }[] = [];
    for (const recipient of batch) {
      if (!recipient.userId) {
        renderFailures.push({ id: recipient.id, errorMessage: "No account for this address" });
        continue;
      }
      try {
        jobs.set(recipient.id, buildEmailJob(step, recipient, randomUUID(), from));
      } catch (error) {
        renderFailures.push({ id: recipient.id, errorMessage: `render: ${errorText(error)}` });
      }
    }

    const list = [...jobs.values()];
    const { moved, failed } = await db.$transaction(async (tx) => {
      // Lock order campaign, step, recipients (see lockCampaign); the step is re-checked
      // inside the lock, so a cancel can't slip in between.
      await lockCampaign(tx, step.campaignId);
      if (!(await lockStepIfSending(tx, stepId))) return { moved: [] as string[], failed: 0 };
      let failed = 0;
      for (const failure of renderFailures) {
        failed += (await tx.campaignRecipient.updateMany({ where: { id: failure.id, status: "pending" }, data: { status: "failed", errorMessage: failure.errorMessage } })).count;
      }
      const movedIds = new Set<string>();
      if (list.length > 0) {
        await tx.emailLog.createMany({
          data: list.map((job) => ({
            id: job.emailLogId,
            userId: batch.find((r) => r.id === job.campaignRecipientId)!.userId!,
            campaignId: step.campaignId,
            campaignStepId: step.id,
            subject: job.subject,
            status: "queued" as const,
          })),
        });
        const tuples = list.map((job) => Prisma.sql`(${job.campaignRecipientId}, ${job.emailLogId})`);
        const rows = await tx.$queryRaw<{ id: string }[]>`
          UPDATE "CampaignRecipient" AS cr
          SET "emailLogId" = v.email_log_id, "status" = 'queued'::"CampaignRecipientStatus", "updatedAt" = NOW()
          FROM (VALUES ${Prisma.join(tuples)}) AS v(id, email_log_id)
          WHERE cr.id = v.id AND cr.status = 'pending'::"CampaignRecipientStatus"
          RETURNING cr.id
        `;
        rows.forEach((r) => movedIds.add(r.id));
        // Rows a cancel got to first: their EmailLog will never be sent.
        const orphans = list.filter((job) => !movedIds.has(job.campaignRecipientId)).map((job) => job.emailLogId);
        if (orphans.length > 0) await tx.emailLog.updateMany({ where: { id: { in: orphans } }, data: { status: "failed", errorMessage: "Step canceled" } });
      }
      // Counted with the move: if queueing the jobs fails below, recovery re-queues these
      // recipients and the count is already right. The campaign keeps the sum of its steps.
      const counters = {
        ...(movedIds.size > 0 && { queuedCount: { increment: movedIds.size } }),
        ...(failed > 0 && { failedCount: { increment: failed } }),
      };
      if (Object.keys(counters).length > 0) {
        await tx.campaignStep.update({ where: { id: stepId }, data: counters });
        await tx.campaign.update({ where: { id: step.campaignId }, data: counters });
      }
      return { moved: [...movedIds], failed };
    });
    if (moved.length > 0) {
      await dispatcher.enqueueRecipients(moved.map((id) => jobs.get(id)!));
      enqueued += moved.length;
    }
    if (moved.length === 0 && failed === 0) break; // nothing moved: don't spin
  }
  return { status: "ok", enqueued };
}

// ---------------------------------------------------------------------------
// Starting a step
// ---------------------------------------------------------------------------

export interface SendAudit {
  actor: AdminActor;
  action: string;
  targetId: string;
  targetType: string;
  details: (result: { audience: number }) => Prisma.InputJsonValue;
}

export type SendStepResult =
  | { status: "ok"; audience: number }
  | { status: "not_found" }
  | { status: "bad_status"; current: CampaignStepStatus }
  | { status: "no_recipients" };

/**
 * Sends a step now (admin): counts its audience, then claims it (draft or scheduled ->
 * sending) and writes the audit row in one transaction, then queues its fan-out; the
 * worker does the rest. "waiting" steps are refused (the step they follow hasn't been
 * sent). An empty audience fails the step (and cancels the steps that follow it). If the
 * fan-out can't be queued (no Redis), the claim is undone (audited as `<action>.undone`)
 * and the error is thrown (CampaignQueueUnavailableError: 503). Nothing can fail between
 * the claim and its audit row, so a step that goes out always has one.
 */
export async function sendStep(stepId: string, audit: SendAudit, db: PrismaClient = prisma): Promise<SendStepResult> {
  const before = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true, campaignId: true, audienceFilter: true, startedAt: true } });
  if (!before) return { status: "not_found" };
  if (before.status !== "draft" && before.status !== "scheduled") return { status: "bad_status", current: before.status };
  const auditRow = (details: Prisma.InputJsonValue, action = audit.action) => ({ action, targetId: audit.targetId, targetType: audit.targetType, details });

  const audience = await countStepAudience(before.campaignId, before.audienceFilter, db);
  const claimed = await db.$transaction(async (tx) => {
    await lockCampaign(tx, before.campaignId);
    const claim = await tx.campaignStep.updateMany({ where: { id: stepId, status: before.status }, data: { status: "sending", startedAt: new Date() } });
    if (claim.count === 0) return false;
    if (audience === 0) {
      await endStep(tx, stepId, before.campaignId, "failed");
      await recordAdminAction(tx, audit.actor, auditRow({ ...(audit.details({ audience: 0 }) as object), error: "Audience resolved to 0 recipients" }));
    } else {
      await rollUpCampaignStatus(before.campaignId, tx);
      await recordAdminAction(tx, audit.actor, auditRow(audit.details({ audience })));
    }
    return true;
  });
  if (!claimed) {
    const current = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true } });
    return current ? { status: "bad_status", current: current.status } : { status: "not_found" };
  }
  if (audience === 0) return { status: "no_recipients" };

  try {
    await getCampaignDispatcher().startStep(stepId);
  } catch (error) {
    await db.$transaction(async (tx) => {
      await lockCampaign(tx, before.campaignId);
      // Only while the fan-out hasn't started (it can't have: its job was never queued).
      const { count } = await tx.campaignStep.updateMany({ where: { id: stepId, status: "sending", totalRecipients: 0 }, data: { status: before.status, startedAt: before.startedAt } });
      if (count === 0) return;
      await rollUpCampaignStatus(before.campaignId, tx);
      await recordAdminAction(tx, audit.actor, auditRow({ error: `Not queued: ${errorText(error)}` }, `${audit.action}.undone`));
    });
    throw error;
  }
  return { status: "ok", audience };
}

/**
 * Scheduler tick: claims up to `limit` steps whose scheduledFor has come (FOR UPDATE SKIP
 * LOCKED, so two workers never take the same step) and queues their fan-out. A step whose
 * fan-out can't be queued goes back to "scheduled" for the next tick. Returns how many started.
 */
export async function runDueSteps(limit = DUE_STEPS_PER_TICK, db: PrismaClient = prisma, now = new Date()): Promise<number> {
  const claimed = await db.$queryRaw<{ id: string; campaignId: string }[]>`
    UPDATE "CampaignStep" SET "status" = 'sending'::"CampaignStepStatus", "startedAt" = NOW(), "updatedAt" = NOW()
    WHERE id IN (
      SELECT id FROM "CampaignStep"
      WHERE "status" = 'scheduled'::"CampaignStepStatus" AND "scheduledFor" <= ${now}
      ORDER BY "scheduledFor" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, "campaignId"
  `;
  let started = 0;
  for (const step of claimed) {
    let queued = true;
    try {
      await getCampaignDispatcher().startStep(step.id);
      started += 1;
    } catch (error) {
      console.error(`[campaigns] could not queue step ${step.id}; back to scheduled:`, errorText(error));
      queued = false;
    }
    // Under the campaign lock: a cancel committing meanwhile can't be overwritten.
    await db.$transaction(async (tx) => {
      await lockCampaign(tx, step.campaignId);
      // Only while the fan-out hasn't created anyone (as in sendStep's undo).
      if (!queued) await tx.campaignStep.updateMany({ where: { id: step.id, status: "sending", totalRecipients: 0 }, data: { status: "scheduled", startedAt: null } });
      await rollUpCampaignStatus(step.campaignId, tx);
    });
  }
  return started;
}

/**
 * The worker's fan-out of a "sending" step: creates its recipients (unless that was
 * already done: totalRecipients is set only once every page is in), queues their emails,
 * and ends the step if nothing is left to send. Safe to run again after a crash.
 */
export async function runStepFanOut(stepId: string, db: PrismaClient = prisma): Promise<{ status: "skipped"; current: CampaignStepStatus | null } | { status: "ok"; created: number; enqueued: number }> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true, campaignId: true, audienceFilter: true, totalRecipients: true } });
  if (step?.status !== "sending") return { status: "skipped", current: step?.status ?? null };

  let created = 0;
  if (step.totalRecipients === 0) {
    const where = await stepAudienceWhere(step.campaignId, step.audienceFilter, db);
    let stopped = false;
    if (where) {
      await forEachAudiencePage(where, async (users) => {
        // A cancel (or anything else) ended the step: stop adding recipients it will never send.
        const current = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true } });
        if (current?.status !== "sending") {
          stopped = true;
          return false;
        }
        created += (await createStepRecipients(stepId, users, db)) ?? 0;
        return true;
      }, { db, pageSize: CHUNK_SIZE_RECIPIENTS });
    }
    const total = stopped ? 0 : await db.campaignRecipient.count({ where: { campaignStepId: stepId } });
    const written =
      !stopped &&
      (await db.$transaction(async (tx) => {
        await lockCampaign(tx, step.campaignId);
        const { count } = await tx.campaignStep.updateMany({ where: { id: stepId, status: "sending" }, data: { totalRecipients: total } });
        if (count > 0) await tx.campaign.update({ where: { id: step.campaignId }, data: { totalRecipients: { increment: total } } });
        return count > 0;
      }));
    if (!written) return { status: "skipped", current: await dropUnsentRecipients(db, stepId) };
  }
  const enqueue = await enqueueStep(stepId, db);
  await finishStepIfDone(stepId, db);
  return { status: "ok", created, enqueued: enqueue.status === "ok" ? enqueue.enqueued : 0 };
}

/**
 * The fan-out stopped because the step is no longer "sending". Ended (canceled): the
 * recipients it added can't be sent (a page can land just after the cancel failed the
 * open ones). Back to draft or scheduled (a send undone after a queue error): they are
 * removed, so the next send adds everyone again (with skipDuplicates a failed row would
 * have kept that user out). Returns the step's status.
 */
async function dropUnsentRecipients(db: PrismaClient, stepId: string): Promise<CampaignStepStatus | null> {
  return db.$transaction(async (tx) => {
    const status = await lockStep(tx, stepId);
    if (status === "draft" || status === "scheduled") {
      await tx.campaignRecipient.deleteMany({ where: { campaignStepId: stepId, status: "pending", emailLogId: null } });
    } else if (status && status !== "sending") {
      await failOpenRecipients(tx, { campaignStepId: stepId }, "Step canceled");
    }
    return status;
  });
}

// ---------------------------------------------------------------------------
// Ending steps
// ---------------------------------------------------------------------------

/**
 * Ends a step (only while it is open), then: "sent" releases the steps that follow it,
 * "failed"/"canceled" cancels them; the campaign status is rolled up. False when the
 * step had already ended.
 */
async function endStep(db: Db, stepId: string, campaignId: string, outcome: "sent" | "failed" | "canceled"): Promise<boolean> {
  await lockCampaign(db, campaignId);
  const { count } = await db.campaignStep.updateMany({
    where: { id: stepId, status: { in: OPEN_STEP_STATUSES } },
    data: { status: outcome, completedAt: new Date() },
  });
  if (count === 0) return false;
  if (outcome === "sent") await propagateStepCompletion(stepId, db);
  else await cancelDependents(stepId, db);
  await rollUpCampaignStatus(campaignId, db);
  return true;
}

/**
 * Ends a "sending" step once none of its recipients is pending or queued, and its
 * recipients were all created: "sent" if any email went out, else "failed". Returns
 * the outcome, or null while it is still going.
 */
export async function finishStepIfDone(stepId: string, db: PrismaClient = prisma): Promise<"sent" | "failed" | null> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true, campaignId: true, totalRecipients: true } });
  if (step?.status !== "sending") return null;
  const total = await db.campaignRecipient.count({ where: { campaignStepId: stepId } });
  if (total > 0 && step.totalRecipients === 0) return null; // fan-out still creating recipients
  const open = await db.campaignRecipient.count({ where: { campaignStepId: stepId, status: { in: ["pending", "queued"] } } });
  if (open > 0) return null;
  const reached = await db.campaignRecipient.count({ where: { campaignStepId: stepId, status: { in: ["sent", "delivered", "opened", "clicked", "bounced"] } } });
  const outcome = reached > 0 ? "sent" : "failed";
  const ended = await db.$transaction((tx) => endStep(tx, stepId, step.campaignId, outcome));
  return ended ? outcome : null;
}

/**
 * The campaign's status from its steps: all finished -> sent (one or more sent),
 * canceled (all canceled) or failed; any sending -> sending; any scheduled or waiting
 * -> scheduled; else draft. Once a step has run (sending, sent or failed), draft steps
 * don't count: a campaign that has sent never goes back to "draft" (which could be
 * deleted or re-targeted). A canceled campaign stays canceled. Sets completedAt /
 * startedAt (completedAt is cleared when a finished campaign sends again).
 * Idempotent; null when the campaign has no steps.
 */
export async function rollUpCampaignStatus(campaignId: string, db: Db = prisma): Promise<CampaignStatus | null> {
  const all = await db.campaignStep.findMany({ where: { campaignId }, select: { status: true } });
  if (all.length === 0) return null;
  const ran = all.some((s) => s.status === "sending" || s.status === "sent" || s.status === "failed");
  const steps = ran ? all.filter((s) => s.status !== "draft") : all;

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
  if (!current) return null;
  if (current.status === "canceled") return "canceled";
  if (current.status === next) return next;

  const data: Prisma.CampaignUpdateInput = { status: next };
  const finished = next === "sent" || next === "failed" || next === "canceled";
  if (finished && !current.completedAt) data.completedAt = new Date();
  if (!finished && current.completedAt) data.completedAt = null;
  if (next === "sending" && !current.startedAt) data.startedAt = new Date();
  // Only from the status read above: a cancel (or another roll-up) committed in between wins.
  const { count } = await db.campaign.updateMany({ where: { id: campaignId, status: current.status }, data });
  return count > 0 ? next : null;
}

/**
 * A step that was "sent" releases the steps still "waiting" on it: they become
 * "scheduled" at completedAt + offsetMinutes (the scheduler sends them when that comes;
 * a time already past means the next tick). Returns how many.
 */
export async function propagateStepCompletion(stepId: string, db: Db = prisma): Promise<number> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId } });
  if (!step || step.status !== "sent" || !step.completedAt) return 0;
  const children = await db.campaignStep.findMany({ where: { offsetFromStepId: stepId, status: "waiting" }, select: { id: true, offsetMinutes: true } });
  let flipped = 0;
  for (const child of children) {
    const runAt = new Date(step.completedAt.getTime() + (child.offsetMinutes ?? 0) * 60_000);
    const result = await db.campaignStep.updateMany({ where: { id: child.id, status: "waiting" }, data: { status: "scheduled", scheduledFor: runAt } });
    flipped += result.count;
  }
  return flipped;
}

/**
 * The steps waiting on a step that failed or was canceled can never run: they (and the
 * steps waiting on them, all the way down) are canceled. Returns how many.
 */
export async function cancelDependents(stepId: string, db: Db = prisma): Promise<number> {
  let canceled = 0;
  let parents = [stepId];
  const seen = new Set(parents);
  while (parents.length > 0) {
    const children = await db.campaignStep.findMany({ where: { offsetFromStepId: { in: parents }, status: "waiting" }, select: { id: true } });
    const ids = children.map((c) => c.id).filter((id) => !seen.has(id));
    if (ids.length === 0) break;
    ids.forEach((id) => seen.add(id));
    const { count } = await db.campaignStep.updateMany({ where: { id: { in: ids }, status: "waiting" }, data: { status: "canceled", completedAt: new Date() } });
    canceled += count;
    parents = ids;
  }
  return canceled;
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

/**
 * A "waiting" relative step whose parent has already ended: scheduled at the parent's
 * completedAt + offset when the parent was sent, canceled when it failed or was canceled.
 * Used when a step is created or edited after its parent ran. Returns the new status, or null.
 */
export async function settleWaitingStep(stepId: string, db: Db = prisma): Promise<"scheduled" | "canceled" | null> {
  const step = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true, offsetFromStepId: true } });
  if (step?.status !== "waiting" || !step.offsetFromStepId) return null;
  const parent = await db.campaignStep.findUnique({ where: { id: step.offsetFromStepId }, select: { status: true } });
  if (parent?.status === "sent") {
    const runAt = await computeStepScheduledFor(stepId, db);
    if (!runAt) return null;
    const { count } = await db.campaignStep.updateMany({ where: { id: stepId, status: "waiting" }, data: { status: "scheduled", scheduledFor: runAt } });
    return count > 0 ? "scheduled" : null;
  }
  if (parent?.status === "failed" || parent?.status === "canceled") {
    const { count } = await db.campaignStep.updateMany({ where: { id: stepId, status: "waiting" }, data: { status: "canceled", completedAt: new Date() } });
    if (count > 0) await cancelDependents(stepId, db);
    return count > 0 ? "canceled" : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cancel
// ---------------------------------------------------------------------------

/** Pending and queued recipients can no longer be sent. */
async function failOpenRecipients(db: Db, where: Prisma.CampaignRecipientWhereInput, errorMessage: string) {
  await db.campaignRecipient.updateMany({ where: { ...where, status: { in: ["pending", "queued"] } }, data: { status: "failed", errorMessage } });
}

/** Ids of the queued recipients whose email jobs a cancel removes. */
async function queuedRecipientIds(db: PrismaClient, where: Prisma.CampaignRecipientWhereInput): Promise<string[]> {
  const rows = await db.campaignRecipient.findMany({ where: { ...where, status: "queued" }, select: { id: true } });
  return rows.map((r) => r.id);
}

/**
 * Removes the not-yet-started email jobs of these recipients, after the cancel committed
 * (if the cancel fails, its recipients keep their jobs). Only a clean-up: the worker
 * skips a recipient that is no longer queued. Never throws.
 */
async function drainRecipientJobs(ids: string[], label: string): Promise<number> {
  return getCampaignDispatcher()
    .removeRecipientJobs(ids)
    .catch((error) => {
      console.warn(`[campaigns] drain of ${label} failed; the worker skips its recipients:`, errorText(error));
      return 0;
    });
}

export type CancelResult = { status: "ok"; drained: number } | { status: "not_found" } | { status: "bad_status"; current: CampaignStepStatus | CampaignStatus };

/**
 * Cancels one step of the campaign: its pending and queued recipients fail ("Step
 * canceled"), its email jobs not yet started are removed (the worker also skips a
 * recipient that is no longer queued), the steps waiting on it are canceled, the campaign
 * status is rolled up. Audited in the same transaction. Allowed in draft, waiting,
 * scheduled, sending.
 */
export async function cancelStep(actor: AdminActor, campaignId: string, stepId: string, db: PrismaClient = prisma): Promise<CancelResult> {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId }, select: { status: true } });
  if (!step) return { status: "not_found" };
  if (!OPEN_STEP_STATUSES.includes(step.status)) return { status: "bad_status", current: step.status };

  const queued = await queuedRecipientIds(db, { campaignStepId: stepId });
  const ended = await db.$transaction(async (tx) => {
    const ok = await endStep(tx, stepId, campaignId, "canceled");
    if (!ok) return false;
    await failOpenRecipients(tx, { campaignStepId: stepId }, "Step canceled");
    await recordAdminAction(tx, actor, { action: "campaign_step.cancel", targetId: stepId, targetType: "CampaignStep", details: { queued: queued.length } });
    return true;
  }, CANCEL_TRANSACTION);
  if (!ended) {
    const current = await db.campaignStep.findUnique({ where: { id: stepId }, select: { status: true } });
    return { status: "bad_status", current: current?.status ?? step.status };
  }
  return { status: "ok", drained: await drainRecipientJobs(queued, `step ${stepId}`) };
}

/**
 * Cancels a campaign (draft, scheduled or sending): every open step is canceled, open
 * recipients fail, the campaign becomes "canceled" (one transaction, with the audit
 * row); then email jobs not yet started are removed. Jobs a worker already took still send.
 */
export async function cancelCampaign(actor: AdminActor, campaignId: string, db: PrismaClient = prisma): Promise<CancelResult> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
  if (!campaign) return { status: "not_found" };
  if (!["draft", "scheduled", "sending"].includes(campaign.status)) return { status: "bad_status", current: campaign.status };

  const queued = await queuedRecipientIds(db, { campaignId });
  const canceled = await db.$transaction(async (tx) => {
    const now = new Date();
    // Campaign first (lock order), and only while it is still open: a campaign whose last
    // step finished meanwhile stays "sent".
    const { count } = await tx.campaign.updateMany({ where: { id: campaignId, status: { in: ["draft", "scheduled", "sending"] } }, data: { status: "canceled", completedAt: now } });
    if (count === 0) return false;
    await tx.campaignStep.updateMany({ where: { campaignId, status: { in: OPEN_STEP_STATUSES } }, data: { status: "canceled", completedAt: now } });
    await failOpenRecipients(tx, { campaignId }, "Campaign canceled");
    await recordAdminAction(tx, actor, { action: "campaign.cancel", targetId: campaignId, targetType: "Campaign", details: { queued: queued.length } });
    return true;
  }, CANCEL_TRANSACTION);
  if (!canceled) {
    const current = await db.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
    return current ? { status: "bad_status", current: current.status } : { status: "not_found" };
  }
  return { status: "ok", drained: await drainRecipientJobs(queued, `campaign ${campaignId}`) };
}

// ---------------------------------------------------------------------------
// Results and counters
// ---------------------------------------------------------------------------

export type RecipientResultStatus = "sent" | "delivered" | "opened" | "clicked" | "bounced" | "failed";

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

const COUNTERS = {
  sent: "sentCount",
  delivered: "deliveredCount",
  opened: "openedCount",
  clicked: "clickedCount",
  bounced: "bouncedCount",
  failed: "failedCount",
} as const;

const FUNNEL = ["sent", "delivered", "opened", "clicked"] as const;

/**
 * The counters a move from `from` to `to` adds one to. The funnel counts everyone who
 * got at least that far, so a recipient whose "opened" event came first is also counted
 * as sent and delivered. A bounce was sent; a failure (from the worker) was not.
 */
export function countersFor(from: CampaignRecipientStatus, to: RecipientResultStatus): (keyof typeof COUNTERS)[] {
  if (STATUS_RANK[to] <= STATUS_RANK[from]) return [];
  // "failed" means never sent: a late Resend email.failed can't undo a sent or delivered
  // email (it would count the person as both delivered and failed).
  if (to === "failed") return STATUS_RANK[from] < STATUS_RANK.sent ? ["failed"] : [];
  if (to === "bounced") return STATUS_RANK[from] < STATUS_RANK.sent ? ["sent", "bounced"] : ["bounced"];
  return FUNNEL.filter((s) => STATUS_RANK[s] > STATUS_RANK[from] && STATUS_RANK[s] <= STATUS_RANK[to]);
}

/** A Resend event's campaign status (a complaint counts as a bounce, as in laneta-server). */
export function campaignStatusForEvent(type: string): RecipientResultStatus | null {
  switch (type) {
    case "email.sent":
      return "sent";
    case "email.delivered":
      return "delivered";
    case "email.opened":
      return "opened";
    case "email.clicked":
      return "clicked";
    case "email.bounced":
    case "email.complained":
      return "bounced";
    case "email.failed":
      return "failed";
    default:
      return null;
  }
}

/**
 * For the worker and the Resend webhook: moves the recipient of an EmailLog forward to
 * `newStatus` and adds to the campaign's and step's counters, under a row lock (two
 * results at once can't both count, and a late event never moves it back). A repeated
 * or older result changes nothing. Then ends the step when nobody is left. Returns the
 * campaign id, or null when the log has no campaign recipient.
 */
export async function recordRecipientResult(
  emailLogId: string,
  newStatus: RecipientResultStatus,
  errorMessage: string | null = null,
  db: PrismaClient = prisma,
): Promise<string | null> {
  return recordResult({ emailLogId }, newStatus, errorMessage, db);
}

/**
 * recordRecipientResult by the recipient's own id, for the worker and recovery: they know
 * the recipient, and its emailLogId is cleared when the user deletes their account (their
 * EmailLogs go), which would leave it "queued" and its step "sending" forever.
 */
export async function recordRecipientResultById(
  recipientId: string,
  newStatus: RecipientResultStatus,
  errorMessage: string | null = null,
  db: PrismaClient = prisma,
): Promise<string | null> {
  return recordResult({ id: recipientId }, newStatus, errorMessage, db);
}

async function recordResult(
  ref: { emailLogId: string } | { id: string },
  newStatus: RecipientResultStatus,
  errorMessage: string | null,
  db: PrismaClient,
): Promise<string | null> {
  const result = await db.$transaction(async (tx) => {
    // Lock order campaign -> step -> recipient (see lockCampaign); the counters below
    // update the campaign and step rows anyway, so this adds no waiting.
    const owner = await tx.campaignRecipient.findFirst({ where: ref, select: { id: true, campaignId: true, campaignStepId: true } });
    if (!owner) return null;
    await lockCampaign(tx, owner.campaignId);
    if (owner.campaignStepId) await lockStep(tx, owner.campaignStepId);
    const rows = await tx.$queryRaw<{ id: string; campaignId: string; campaignStepId: string | null; status: CampaignRecipientStatus }[]>`
      SELECT id, "campaignId", "campaignStepId", status FROM "CampaignRecipient" WHERE id = ${owner.id} FOR UPDATE
    `;
    const recipient = rows[0];
    if (!recipient) return null;
    const counters = countersFor(recipient.status, newStatus);
    if (counters.length === 0) {
      if (errorMessage && newStatus === recipient.status) await tx.campaignRecipient.update({ where: { id: recipient.id }, data: { errorMessage } });
      return { recipient, moved: false };
    }
    await tx.campaignRecipient.update({ where: { id: recipient.id }, data: { status: newStatus, ...(errorMessage && { errorMessage }) } });
    const increments = Object.fromEntries(counters.map((c) => [COUNTERS[c], { increment: 1 }]));
    await tx.campaign.update({ where: { id: recipient.campaignId }, data: increments });
    if (recipient.campaignStepId) await tx.campaignStep.update({ where: { id: recipient.campaignStepId }, data: increments });
    return { recipient, moved: true };
  });
  if (!result) return null;
  const { recipient, moved } = result;
  if (moved && STATUS_RANK[newStatus] >= STATUS_RANK.sent) {
    if (recipient.campaignStepId) await finishStepIfDone(recipient.campaignStepId, db);
    else {
      const open = await db.campaignRecipient.count({ where: { campaignId: recipient.campaignId, status: { in: ["pending", "queued"] } } });
      if (open === 0) await db.campaign.updateMany({ where: { id: recipient.campaignId, status: "sending" }, data: { status: "sent", completedAt: new Date() } });
    }
  }
  return recipient.campaignId;
}

// ---------------------------------------------------------------------------
// Recovery
// ---------------------------------------------------------------------------

/** A step "sending" this long without finishing gets its fan-out queued again. */
export const STUCK_STEP_MS = 15 * 60_000;
/** A recipient "queued" this long gets its email job queued again (a no-op while the job is waiting or running). */
export const STUCK_RECIPIENT_MS = 30 * 60_000;
const RECOVERY_BATCH = 500;

/**
 * Worker cron: puts back what a crash or a Redis outage left behind.
 * - Steps "sending" for STUCK_STEP_MS with recipients still pending (or none created
 *   yet): their fan-out is queued again (safe to re-run); a step with nothing left ends.
 * - Recipients "queued" for STUCK_RECIPIENT_MS: if their EmailLog already went out, the
 *   result is recorded; else their job is queued again (requeueRecipients: a no-op while
 *   the job is still waiting or running; a job BullMQ kept as failed or completed, e.g.
 *   one that stalled twice in a deploy, is replaced; the Resend idempotency key stops a
 *   second send).
 */
export async function recoverStuckCampaigns(db: PrismaClient = prisma, now = Date.now()): Promise<{ steps: number; recipients: number }> {
  const dispatcher = getCampaignDispatcher();
  const stuckSteps = await db.campaignStep.findMany({
    where: { status: "sending", startedAt: { lt: new Date(now - STUCK_STEP_MS) } },
    select: { id: true, totalRecipients: true },
    take: RECOVERY_BATCH,
  });
  let steps = 0;
  for (const step of stuckSteps) {
    const pending = await db.campaignRecipient.count({ where: { campaignStepId: step.id, status: "pending" } });
    if (pending > 0 || step.totalRecipients === 0) {
      await dispatcher.startStep(step.id);
      steps += 1;
    } else if (await finishStepIfDone(step.id, db)) steps += 1;
  }

  const stuck = await db.campaignRecipient.findMany({
    where: { status: "queued", updatedAt: { lt: new Date(now - STUCK_RECIPIENT_MS) }, campaignStepId: { not: null } },
    select: { id: true, userId: true, email: true, paramsSnapshot: true, emailLogId: true, campaignStepId: true, emailLog: { select: { status: true } } },
    orderBy: { updatedAt: "asc" },
    take: RECOVERY_BATCH,
  });
  const requeue: CampaignEmailJob[] = [];
  const stepsById = new Map<string, StepForJobs & { status: CampaignStepStatus }>();
  // Every recipient read here leaves "queued" or is re-queued (which bumps updatedAt), so
  // rows that can't be re-queued never fill the next sweeps' batch.
  const giveUp = async (recipientId: string, message: string, emailLogId?: string) => {
    if (emailLogId) await db.emailLog.updateMany({ where: { id: emailLogId, status: "queued" }, data: { status: "failed", errorMessage: message } });
    await recordRecipientResultById(recipientId, "failed", message, db);
  };
  for (const recipient of stuck) {
    if (!recipient.emailLogId) {
      // The user deleted their account: their EmailLogs went with it.
      await giveUp(recipient.id, "Not sent: account deleted");
      continue;
    }
    const logStatus = recipient.emailLog?.status;
    if (logStatus && logStatus !== "queued") {
      const status: RecipientResultStatus = logStatus === "complained" ? "bounced" : logStatus;
      await recordRecipientResultById(recipient.id, status, null, db);
      continue;
    }
    let step = stepsById.get(recipient.campaignStepId!);
    if (!step) {
      const found = await db.campaignStep.findUnique({
        where: { id: recipient.campaignStepId! },
        select: { id: true, campaignId: true, subject: true, html: true, fromName: true, fromEmail: true, status: true },
      });
      if (!found) continue; // can't happen: the step's recipients go with it (cascade)
      step = found;
      stepsById.set(found.id, found);
    }
    if (step.status !== "sending") {
      await giveUp(recipient.id, `Not sent: step is ${step.status}`, recipient.emailLogId);
      continue;
    }
    try {
      requeue.push(buildEmailJob(step, recipient, recipient.emailLogId, stepFrom(step)));
    } catch (error) {
      await giveUp(recipient.id, `render: ${errorText(error)}`, recipient.emailLogId);
    }
  }
  if (requeue.length > 0) {
    await dispatcher.requeueRecipients(requeue);
    await db.campaignRecipient.updateMany({ where: { id: { in: requeue.map((j) => j.campaignRecipientId) }, status: "queued" }, data: { updatedAt: new Date() } });
  }
  return { steps, recipients: requeue.length };
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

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

/**
 * Per-status recipient counts (fresh from the rows, unlike the cached counters) and
 * rates. A recipient is counted once, under its latest status; the rates count everyone
 * who got at least that far (laneta-server's open rate left out everyone who clicked).
 */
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
  stats.openRate = reached ? (stats.opened + stats.clicked) / reached : 0;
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

import { prisma, Prisma, type CampaignStatus, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { toCsv, type CsvColumn } from "../admin/csv";
import { parseAdminPaging, parseDateRange, parseList, parseSort } from "../admin/filters";
import { getEmailConfig } from "../email/config";
import { resendSender, type EmailSender } from "../email";
import { validateAudienceConfig } from "./audience";
import { getCampaignStats, getCampaignStepStats, rollUpCampaignStatus, sendStep } from "./service";
import { extractVariables, getRenderer, listRenderers, renderForCampaign, renderTemplate } from "./templates";
import {
  bodyObject,
  isObject,
  parseScheduledFor,
  sanitizeCampaignBody,
  sanitizeStepBody,
  validateCampaignForCreate,
  validateStepBody,
  validateTestEmail,
  HTML_SCRIPT_REGEX,
  type StepFields,
} from "./validation";

// Admin operations behind /api/admin/campaigns, rewritten from laneta-server
// routes/adminCampaigns.js. Each change and its AuditLog row commit together.
// Outcomes that were an HTTP status in laneta-server come back as a `status` for
// the route to map: invalid (400), not_found (404), conflict (409).

const CAMPAIGN_STATUSES = ["draft", "scheduled", "sending", "sent", "failed", "canceled"] as const satisfies readonly CampaignStatus[];
const RECIPIENT_STATUSES = ["pending", "queued", "sent", "delivered", "bounced", "failed", "opened", "clicked"] as const;
const CREATOR = { select: { id: true, email: true, firstName: true, lastName: true } } as const;

export type Invalid = { status: "invalid"; error: string };
export type NotFound = { status: "not_found" };
export type Conflict = { status: "conflict"; error: string };
const invalid = (error: string): Invalid => ({ status: "invalid", error });
const conflict = (error: string): Conflict => ({ status: "conflict", error });

const json = (value: unknown) => value as Prisma.InputJsonValue;

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

/**
 * GET /api/admin/campaigns. Filters: status (list), search (name), createdById,
 * from/to/days (created), sentFrom/sentTo (startedAt); sortBy createdAt, startedAt,
 * completedAt, name, status; page, limit (1-100, default 20).
 */
export async function listCampaigns(params: URLSearchParams, db: PrismaClient = prisma) {
  const { page, limit } = parseAdminPaging(params);
  const where: Prisma.CampaignWhereInput = {};
  const statuses = parseList(params, "status", CAMPAIGN_STATUSES);
  if (statuses) where.status = { in: statuses };
  const search = params.get("search");
  if (search) where.name = { contains: search, mode: "insensitive" };
  const createdById = params.get("createdById");
  if (createdById) where.createdById = createdById;
  const created = parseDateRange(params.get("from"), params.get("to"), params.get("days"));
  if (created) where.createdAt = created;
  const sent = parseDateRange(params.get("sentFrom"), params.get("sentTo"));
  if (sent) where.startedAt = sent;

  const [items, total] = await Promise.all([
    db.campaign.findMany({
      where,
      orderBy: parseSort(params, ["createdAt", "startedAt", "completedAt", "name", "status"] as const, "createdAt"),
      skip: (page - 1) * limit,
      take: limit,
      include: { createdBy: CREATOR },
    }),
    db.campaign.count({ where }),
  ]);
  return { page, limit, total, totalPages: Math.ceil(total / limit), items };
}

type ListedCampaign = Awaited<ReturnType<typeof listCampaigns>>["items"][number];

const col = <R, K extends keyof R & string>(key: K): CsvColumn<R> => ({ label: key, value: (row) => row[key] });

const CAMPAIGNS_CSV: CsvColumn<ListedCampaign>[] = [
  col("id"), col("name"), col("subject"), col("status"), col("audienceType"), col("totalRecipients"),
  col("sentCount"), col("deliveredCount"), col("openedCount"), col("clickedCount"), col("bouncedCount"),
  { label: "createdByEmail", value: (c) => c.createdBy.email },
  col("createdAt"), col("startedAt"), col("completedAt"),
];

export function campaignsCsv(items: readonly ListedCampaign[]): string {
  return toCsv(items, CAMPAIGNS_CSV);
}

// ---------------------------------------------------------------------------
// Create, read, update, delete
// ---------------------------------------------------------------------------

/** Campaign creation needs a user to own it; the internal API key has none. */
export type NoAdmin = { status: "no_admin" };

/**
 * POST /api/admin/campaigns. Creates the campaign and its step 1 (same send fields);
 * with scheduledFor both start "scheduled", else "draft".
 */
export async function createCampaign(actor: AdminActor, rawBody: unknown, db: PrismaClient = prisma) {
  if (!actor.adminId) return { status: "no_admin" } satisfies NoAdmin;
  const { fields: body, error } = sanitizeCampaignBody(rawBody);
  if (error) return invalid(error);
  const problem = validateCampaignForCreate(body);
  if (problem) return invalid(problem);

  const scheduledFor = body.scheduledFor ?? null;
  const status = scheduledFor ? "scheduled" : "draft";
  const send = {
    subject: body.subject!,
    fromName: body.fromName || "LA NETA",
    fromEmail: body.fromEmail || null,
    html: body.html!,
    variables: json(body.variables ?? []),
    staticParams: json(body.staticParams ?? {}),
  };
  const campaign = await db.$transaction(async (tx) => {
    const c = await tx.campaign.create({
      data: {
        ...send,
        name: body.name!,
        audienceType: body.audienceType as never,
        audienceConfig: json(body.audienceConfig ?? {}),
        scheduledFor,
        status,
        createdById: actor.adminId!,
      },
    });
    await tx.campaignStep.create({
      data: { ...send, campaignId: c.id, ordinal: 1, audienceFilter: {}, triggerType: "absolute", scheduledFor, status },
    });
    await recordAdminAction(tx, actor, { action: "campaign.create", targetId: c.id, targetType: "Campaign", details: { name: c.name } });
    return c;
  });
  return { status: "ok", campaign } as const;
}

/** GET /api/admin/campaigns/templates/list: the system templates a campaign can start from. */
export function listCampaignTemplates() {
  return listRenderers().map((type) => {
    try {
      const r = renderForCampaign(type);
      return {
        type,
        subject: r.subject,
        preview: r.preview || null,
        variables: r.variables || [],
        defaultAudienceType: r.defaultAudienceType || null,
        defaultAudienceConfig: r.defaultAudienceConfig || null,
      };
    } catch (error) {
      return { type, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

/**
 * POST /api/admin/campaigns/from-template { templateType, name, audienceType?,
 * audienceConfig?, subject?, scheduledFor?, fromName?, fromEmail?, staticParams? }:
 * a campaign with the renderer's steps (relative steps start "waiting"; with
 * scheduledFor, step 1 and the campaign start "scheduled"). The campaign's subject
 * (not the steps') takes the `subject` override, as in laneta-server.
 */
export async function createCampaignFromTemplate(actor: AdminActor, rawBody: unknown, db: PrismaClient = prisma) {
  if (!actor.adminId) return { status: "no_admin" } satisfies NoAdmin;
  const body = bodyObject(rawBody);
  const templateType = body.templateType;
  if (typeof templateType !== "string" || !templateType || !getRenderer(templateType)) {
    return invalid(`Unknown templateType: ${templateType}. Available: ${listRenderers().join(", ")}`);
  }
  if (!body.name || typeof body.name !== "string") return invalid("name is required");

  const rendered = renderForCampaign(templateType);
  const audienceType = (body.audienceType as string) || rendered.defaultAudienceType || "segment";
  const audienceConfig = (body.audienceConfig as Record<string, unknown>) || rendered.defaultAudienceConfig || { segment: "all_subscribers" };
  const audienceProblem = validateAudienceConfig(audienceType, audienceConfig);
  if (audienceProblem) return invalid(audienceProblem);
  const sched = parseScheduledFor(body.scheduledFor);
  if ("error" in sched) return invalid(sched.error);

  const fromName = (body.fromName as string) || "LA NETA";
  const fromEmail = (body.fromEmail as string) || null;
  const variables = json(rendered.variables || []);
  const staticParams = json(body.staticParams || {});
  const declaredSteps = rendered.steps?.length
    ? rendered.steps
    : [{ name: undefined, subject: rendered.subject, html: rendered.html, audienceFilter: {}, triggerType: "absolute" as const }];
  const first = declaredSteps[0]!;

  const campaign = await db.$transaction(async (tx) => {
    const c = await tx.campaign.create({
      data: {
        name: body.name!.toString().trim(),
        subject: typeof body.subject === "string" ? body.subject : first.subject,
        fromName,
        fromEmail,
        html: first.html,
        variables,
        staticParams,
        audienceType: audienceType as never,
        audienceConfig: json(audienceConfig),
        scheduledFor: sched.value,
        status: sched.value ? "scheduled" : "draft",
        createdById: actor.adminId!,
      },
    });
    const stepIds: string[] = [];
    for (const [index, declared] of declaredSteps.entries()) {
      const ordinal = index + 1;
      const triggerType = declared.triggerType || "absolute";
      let status: "draft" | "waiting" | "scheduled" = "draft";
      let scheduledFor: Date | null = null;
      let offsetFromStepId: string | null = null;
      if (triggerType === "absolute") {
        if (ordinal === 1 && sched.value) {
          status = "scheduled";
          scheduledFor = sched.value;
        }
      } else {
        status = "waiting";
        const parentOrdinal = declared.offsetFromOrdinal || ordinal - 1;
        if (parentOrdinal < 1 || parentOrdinal >= ordinal) throw new Error(`Renderer step ${ordinal} has invalid offsetFromOrdinal=${parentOrdinal}`);
        offsetFromStepId = stepIds[parentOrdinal - 1] ?? null;
        if (!offsetFromStepId) throw new Error(`Could not resolve parent stepId for ordinal ${parentOrdinal}`);
      }
      const step = await tx.campaignStep.create({
        data: {
          campaignId: c.id,
          ordinal,
          name: declared.name || null,
          subject: declared.subject,
          fromName,
          fromEmail,
          html: declared.html,
          variables,
          staticParams,
          audienceFilter: json(declared.audienceFilter || {}),
          triggerType,
          scheduledFor,
          offsetFromStepId,
          offsetMinutes: triggerType === "relative_to_previous" ? declared.offsetMinutes || null : null,
          status,
        },
      });
      stepIds.push(step.id);
    }
    await recordAdminAction(tx, actor, {
      action: "campaign.create_from_template",
      targetId: c.id,
      targetType: "Campaign",
      details: { templateType, scheduledFor: c.scheduledFor?.toISOString() ?? null },
    });
    return c;
  });
  return { status: "ok", campaign } as const;
}

/** GET /api/admin/campaigns/:id with its steps in journey order. Null when unknown. */
export function getCampaign(id: string, db: PrismaClient = prisma) {
  return db.campaign.findUnique({
    where: { id },
    include: { createdBy: CREATOR, steps: { orderBy: { ordinal: "asc" } } },
  });
}

/**
 * PATCH /api/admin/campaigns/:id: only while draft or scheduled. The send fields
 * (subject, fromName, fromEmail, html, variables, staticParams, scheduledFor) are
 * copied to step 1 while it is draft or scheduled; setting scheduledFor makes it
 * "scheduled", clearing it "draft".
 */
export async function updateCampaign(actor: AdminActor, id: string, rawBody: unknown, db: PrismaClient = prisma) {
  const existing = await db.campaign.findUnique({ where: { id } });
  if (!existing) return { status: "not_found" } as const;
  if (existing.status !== "draft" && existing.status !== "scheduled") return conflict(`Cannot edit campaign in status ${existing.status}`);

  const { fields: body, error } = sanitizeCampaignBody(rawBody);
  if (error) return invalid(error);
  if (body.html && HTML_SCRIPT_REGEX.test(body.html)) return invalid("html must not contain <script> tags");
  if (body.audienceType || body.audienceConfig) {
    const problem = validateAudienceConfig(
      body.audienceType || existing.audienceType,
      body.audienceConfig || (isObject(existing.audienceConfig) ? existing.audienceConfig : {}),
    );
    if (problem) return invalid(problem);
  }

  const stepData: Prisma.CampaignStepUpdateManyMutationInput = {};
  for (const key of ["subject", "fromName", "fromEmail", "html", "scheduledFor"] as const) {
    if (key in body) (stepData as Record<string, unknown>)[key] = body[key];
  }
  if ("variables" in body) stepData.variables = json(body.variables);
  if ("staticParams" in body) stepData.staticParams = json(body.staticParams);
  if ("scheduledFor" in body) stepData.status = body.scheduledFor ? "scheduled" : "draft";

  const { variables, staticParams, audienceConfig, audienceType, ...plain } = body;
  const data: Prisma.CampaignUncheckedUpdateInput = {
    ...plain,
    ...(audienceType && { audienceType: audienceType as never }),
    ...(variables && { variables: json(variables) }),
    ...(staticParams && { staticParams: json(staticParams) }),
    ...(audienceConfig && { audienceConfig: json(audienceConfig) }),
  };
  const campaign = await db.$transaction(async (tx) => {
    const c = await tx.campaign.update({ where: { id }, data });
    if (Object.keys(stepData).length > 0) {
      // never overwrite a step that is already running
      await tx.campaignStep.updateMany({ where: { campaignId: id, ordinal: 1, status: { in: ["draft", "scheduled"] } }, data: stepData });
    }
    await recordAdminAction(tx, actor, { action: "campaign.update", targetId: id, targetType: "Campaign", details: { fields: Object.keys(body) } });
    return c;
  });
  return { status: "ok", campaign } as const;
}

/** DELETE /api/admin/campaigns/:id: only draft, canceled or failed (recipients and steps cascade). */
export async function deleteCampaign(actor: AdminActor, id: string, db: PrismaClient = prisma) {
  const existing = await db.campaign.findUnique({ where: { id } });
  if (!existing) return { status: "not_found" } as const;
  if (!["draft", "canceled", "failed"].includes(existing.status)) return conflict(`Cannot delete campaign in status ${existing.status}`);
  await db.$transaction(async (tx) => {
    await tx.campaign.delete({ where: { id } });
    await recordAdminAction(tx, actor, { action: "campaign.delete", targetId: id, targetType: "Campaign", details: { name: existing.name } });
  });
  return { status: "ok" } as const;
}

// ---------------------------------------------------------------------------
// Audience preview, preview, test send
// ---------------------------------------------------------------------------

/** The `params` object of a preview or test body (empty when absent). */
function bodyParams(rawBody: unknown): Record<string, unknown> {
  const params = bodyObject(rawBody).params;
  return params && typeof params === "object" ? (params as Record<string, unknown>) : {};
}

/** What preview and test render: step 1, or the campaign's own fields when it has no step. */
async function sendSource(campaignId: string, db: PrismaClient) {
  const step = await db.campaignStep.findFirst({ where: { campaignId, ordinal: 1 } });
  if (step) return step;
  return db.campaign.findUnique({ where: { id: campaignId } });
}

type Source = NonNullable<Awaited<ReturnType<typeof sendSource>>>;

function renderPreview(source: Pick<Source, "html" | "subject" | "staticParams">, rawBody: unknown) {
  const merged = { ...(isObject(source.staticParams) ? source.staticParams : {}), ...bodyParams(rawBody) };
  return {
    html: renderTemplate(source.html, merged),
    subject: renderTemplate(source.subject, merged),
    detectedVariables: extractVariables(source.html),
  };
}

/** POST /api/admin/campaigns/:id/preview { params }: step 1 rendered, nothing sent. Null when unknown. */
export async function previewCampaign(campaignId: string, rawBody: unknown, db: PrismaClient = prisma) {
  const source = await sendSource(campaignId, db);
  return source ? renderPreview(source, rawBody) : null;
}

/** POST /api/admin/campaigns/:id/steps/:stepId/preview. Null when the step isn't in the campaign. */
export async function previewStep(campaignId: string, stepId: string, rawBody: unknown, db: PrismaClient = prisma) {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
  return step ? renderPreview(step, rawBody) : null;
}

export interface TestDeps {
  /** Default: Resend (needs RESEND_API_KEY). */
  sender?: EmailSender;
}

async function sendTest(
  actor: AdminActor,
  source: Pick<Source, "html" | "subject" | "staticParams" | "fromName" | "fromEmail">,
  rawBody: unknown,
  tags: { name: string; value: string }[],
  audit: { action: string; targetId: string; targetType: string },
  { sender }: TestDeps,
  db: PrismaClient,
) {
  const email = bodyObject(rawBody).email;
  const problem = validateTestEmail(email);
  if (problem) return invalid(problem);
  const to = email as string;

  const params = bodyParams(rawBody);
  const merged = { ...(isObject(source.staticParams) ? source.staticParams : {}), email: to, firstName: params.firstName || "Test", ...params };
  const config = getEmailConfig();
  const result = await (sender ?? resendSender()).send({
    from: source.fromEmail ? `${source.fromName || "LA NETA"} <${source.fromEmail}>` : config.from,
    to,
    replyTo: config.replyTo,
    subject: `[TEST] ${renderTemplate(source.subject, merged)}`,
    html: renderTemplate(source.html, merged),
    tags,
  });
  if (!result.ok) return { status: "send_failed", error: result.error } as const;
  await recordAdminAction(db, actor, { ...audit, details: { email: to } });
  return { status: "ok", resendId: result.id } as const;
}

/**
 * POST /api/admin/campaigns/:id/test { email, params }: step 1 to one address, subject
 * prefixed [TEST], straight through the email sender (not the dispatcher), no
 * EmailLog or recipient row. send_failed (502) carries the sender's error.
 */
export async function sendCampaignTest(actor: AdminActor, campaignId: string, rawBody: unknown, deps: TestDeps = {}, db: PrismaClient = prisma) {
  const source = await sendSource(campaignId, db);
  if (!source) return { status: "not_found" } as const;
  return sendTest(
    actor,
    source,
    rawBody,
    [{ name: "category", value: "campaign_test" }, { name: "campaign_id", value: campaignId }],
    { action: "campaign.test", targetId: campaignId, targetType: "Campaign" },
    deps,
    db,
  );
}

/** POST /api/admin/campaigns/:id/steps/:stepId/test, as sendCampaignTest for one step. */
export async function sendStepTest(
  actor: AdminActor,
  campaignId: string,
  stepId: string,
  rawBody: unknown,
  deps: TestDeps = {},
  db: PrismaClient = prisma,
) {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
  if (!step) return { status: "not_found" } as const;
  return sendTest(
    actor,
    step,
    rawBody,
    [{ name: "category", value: "campaign_step_test" }, { name: "campaign_id", value: campaignId }, { name: "campaign_step_id", value: step.id }],
    { action: "campaign_step.test", targetId: step.id, targetType: "CampaignStep" },
    deps,
    db,
  );
}

// ---------------------------------------------------------------------------
// Schedule, unschedule
// ---------------------------------------------------------------------------

function parseRunAt(rawBody: unknown, sendNow: string): Invalid | { runAt: Date } {
  const sched = parseScheduledFor(bodyObject(rawBody).runAt);
  if ("error" in sched) return invalid(sched.error);
  if (!sched.value) return invalid("runAt is required");
  if (sched.value.getTime() <= Date.now()) return invalid(`runAt must be in the future; use ${sendNow} to dispatch immediately`);
  return { runAt: sched.value };
}

/**
 * POST /api/admin/campaigns/:id/send: sends step 1 now (draft or scheduled). Later steps
 * go through sendStepNow or their schedule. 409 when it can't be sent, or when the audience is
 * empty (laneta-server answered 500 for that; the step is marked failed either way).
 */
export async function sendCampaign(actor: AdminActor, campaignId: string, db: PrismaClient = prisma) {
  const step1 = await db.campaignStep.findFirst({ where: { campaignId, ordinal: 1 }, select: { id: true, status: true } });
  if (!step1) return { status: "not_found", what: "Campaign or step 1" } as const;
  if (!["draft", "scheduled"].includes(step1.status)) return conflict(`Cannot send step in status ${step1.status}`);
  const result = await sendStep(
    step1.id,
    {
      actor,
      action: "campaign.send",
      targetId: campaignId,
      targetType: "Campaign",
      details: (r) => ({ stepId: step1.id, recipientsCreated: r.created, enqueued: r.enqueued }),
    },
    db,
  );
  if (result.status === "ok") return { status: "ok", recipientsCreated: result.created, enqueued: result.enqueued } as const;
  if (result.status === "bad_status") return conflict(`Cannot send step in status ${result.current}`);
  if (result.status === "no_recipients") return conflict("Audience resolved to 0 recipients");
  return { status: "not_found", what: "Campaign or step 1" } as const;
}

/** POST .../steps/:stepId/send-now: sends a draft or scheduled step now (a "waiting" one is refused). */
export async function sendStepNow(actor: AdminActor, campaignId: string, stepId: string, db: PrismaClient = prisma) {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId }, select: { id: true, status: true } });
  if (!step) return { status: "not_found" } as const;
  if (!["draft", "scheduled"].includes(step.status)) return conflict(`Cannot send step in status ${step.status}`);
  const result = await sendStep(
    stepId,
    { actor, action: "campaign_step.send_now", targetId: stepId, targetType: "CampaignStep", details: (r) => ({ created: r.created, enqueued: r.enqueued }) },
    db,
  );
  if (result.status === "ok") return { status: "ok", created: result.created, enqueued: result.enqueued } as const;
  if (result.status === "bad_status") return conflict(`Cannot send step in status ${result.current}`);
  if (result.status === "no_recipients") return conflict("Audience resolved to 0 recipients");
  return { status: "not_found" } as const;
}

/**
 * POST /api/admin/campaigns/:id/schedule { runAt }: schedules step 1 (absolute trigger
 * only) and the campaign for a future time. Callable again to move the time. Nothing
 * sends it yet: the scheduler (worker) picks it up when due.
 */
export async function scheduleCampaign(actor: AdminActor, id: string, rawBody: unknown, db: PrismaClient = prisma) {
  const existing = await db.campaign.findUnique({ where: { id } });
  if (!existing) return { status: "not_found" } as const;
  if (existing.status !== "draft" && existing.status !== "scheduled") return conflict(`Cannot schedule campaign in status ${existing.status}`);
  const parsed = parseRunAt(rawBody, "/send");
  if ("status" in parsed) return parsed;

  const step1 = await db.campaignStep.findFirst({ where: { campaignId: id, ordinal: 1 }, select: { id: true, triggerType: true, status: true } });
  if (!step1) return { status: "not_found", what: "Step 1" } as const;
  if (step1.triggerType !== "absolute") return conflict("Step 1 has a relative trigger; schedule it via /steps/:stepId/schedule");
  if (!["draft", "scheduled"].includes(step1.status)) return conflict(`Cannot schedule step in status ${step1.status}`);

  const campaign = await db.$transaction(async (tx) => {
    const c = await tx.campaign.update({ where: { id }, data: { status: "scheduled", scheduledFor: parsed.runAt } });
    await tx.campaignStep.update({ where: { id: step1.id }, data: { status: "scheduled", scheduledFor: parsed.runAt } });
    await recordAdminAction(tx, actor, {
      action: "campaign.schedule",
      targetId: id,
      targetType: "Campaign",
      details: { scheduledFor: parsed.runAt.toISOString(), stepId: step1.id },
    });
    return c;
  });
  return { status: "ok", campaign } as const;
}

/** POST /api/admin/campaigns/:id/unschedule: a scheduled campaign (and its step 1) back to draft. */
export async function unscheduleCampaign(actor: AdminActor, id: string, db: PrismaClient = prisma) {
  const existing = await db.campaign.findUnique({ where: { id } });
  if (!existing) return { status: "not_found" } as const;
  if (existing.status !== "scheduled") return conflict(`Cannot unschedule campaign in status ${existing.status}`);
  const campaign = await db.$transaction(async (tx) => {
    const c = await tx.campaign.update({ where: { id }, data: { status: "draft", scheduledFor: null } });
    await tx.campaignStep.updateMany({ where: { campaignId: id, ordinal: 1, status: "scheduled" }, data: { status: "draft", scheduledFor: null } });
    await recordAdminAction(tx, actor, { action: "campaign.unschedule", targetId: id, targetType: "Campaign" });
    return c;
  });
  return { status: "ok", campaign } as const;
}

// ---------------------------------------------------------------------------
// Recipients, stats
// ---------------------------------------------------------------------------

/**
 * GET /api/admin/campaigns/:id/recipients. Filters: stepId, status (list), search
 * (email), from/to/days; sortBy createdAt, updatedAt, email, status (default createdAt
 * asc); page, limit (1-200, default 50).
 */
export async function listCampaignRecipients(campaignId: string, params: URLSearchParams, db: PrismaClient = prisma) {
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "", 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(params.get("limit") ?? "", 10) || 50));
  const where: Prisma.CampaignRecipientWhereInput = { campaignId };
  const stepId = params.get("stepId");
  if (stepId) where.campaignStepId = stepId;
  const statuses = parseList(params, "status", RECIPIENT_STATUSES);
  if (statuses) where.status = { in: statuses };
  const search = params.get("search");
  if (search) where.email = { contains: search, mode: "insensitive" };
  const range = parseDateRange(params.get("from"), params.get("to"), params.get("days"));
  if (range) where.createdAt = range;

  const sortBy = params.get("sortBy");
  const sortField = (["createdAt", "updatedAt", "email", "status"] as const).find((f) => f === sortBy) ?? "createdAt";
  const orderBy = { [sortField]: params.get("sortDir") === "desc" ? "desc" : "asc" } as Prisma.CampaignRecipientOrderByWithRelationInput;

  const [items, total] = await Promise.all([
    db.campaignRecipient.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: { emailLog: { select: { sentAt: true, deliveredAt: true, openedAt: true, clickedAt: true, errorMessage: true, status: true } } },
    }),
    db.campaignRecipient.count({ where }),
  ]);
  return { page, limit, total, totalPages: Math.ceil(total / limit), items };
}

type ListedRecipient = Awaited<ReturnType<typeof listCampaignRecipients>>["items"][number];

const RECIPIENTS_CSV: CsvColumn<ListedRecipient>[] = [
  col("email"), col("status"), col("errorMessage"),
  { label: "sentAt", value: (r) => r.emailLog?.sentAt },
  { label: "deliveredAt", value: (r) => r.emailLog?.deliveredAt },
  { label: "openedAt", value: (r) => r.emailLog?.openedAt },
  { label: "clickedAt", value: (r) => r.emailLog?.clickedAt },
  col("createdAt"),
];

export function campaignRecipientsCsv(items: readonly ListedRecipient[]): string {
  return toCsv(items, RECIPIENTS_CSV);
}

/** Opens and clicks per hour over the 24 hours after the campaign started. */
async function openClickSeries(campaignId: string, startedAt: Date, db: PrismaClient) {
  const rows = await db.$queryRaw<{ bucket: Date; opened: bigint; clicked: bigint }[]>`
    SELECT
      DATE_TRUNC('hour', "openedAt") AS bucket,
      COUNT(*) FILTER (WHERE "openedAt" IS NOT NULL) AS opened,
      COUNT(*) FILTER (WHERE "clickedAt" IS NOT NULL) AS clicked
    FROM "EmailLog"
    WHERE "campaignId" = ${campaignId}
      AND "openedAt" >= ${startedAt}
      AND "openedAt" < ${new Date(startedAt.getTime() + 24 * 3600 * 1000)}
    GROUP BY bucket
    ORDER BY bucket ASC
  `;
  return rows.map((r) => ({ bucket: r.bucket, opened: Number(r.opened), clicked: Number(r.clicked) }));
}

/** GET /api/admin/campaigns/:id/stats: { campaign, stats, timeseries, steps, stepAggregate }. Null when unknown. */
export async function getCampaignStatsView(campaignId: string, db: PrismaClient = prisma) {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;
  const [stats, stepStats, timeseries] = await Promise.all([
    getCampaignStats(campaignId, db),
    getCampaignStepStats(campaignId, db),
    campaign.startedAt ? openClickSeries(campaign.id, campaign.startedAt, db) : [],
  ]);
  return { campaign, stats, timeseries, steps: stepStats.steps, stepAggregate: stepStats.aggregate };
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/** GET /api/admin/campaigns/:id/steps. */
export function listSteps(campaignId: string, db: PrismaClient = prisma) {
  return db.campaignStep.findMany({ where: { campaignId }, orderBy: { ordinal: "asc" } });
}

/** GET /api/admin/campaigns/:id/steps/:stepId. Null when it isn't in the campaign. */
export function getStep(campaignId: string, stepId: string, db: PrismaClient = prisma) {
  return db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
}

const stepData = (fields: StepFields): Prisma.CampaignStepUncheckedUpdateInput => {
  const { variables, staticParams, audienceFilter, ...rest } = fields;
  return {
    ...(rest as Prisma.CampaignStepUncheckedUpdateInput),
    ...(variables && { variables: json(variables) }),
    ...(staticParams && { staticParams: json(staticParams) }),
    ...(audienceFilter && { audienceFilter: json(audienceFilter) }),
  };
};

/**
 * POST /api/admin/campaigns/:id/steps: appends a step (any campaign but a canceled
 * one; the campaign status is rolled up again). Starts "waiting" when relative,
 * "scheduled" when absolute with scheduledFor, else "draft".
 */
export async function createStep(actor: AdminActor, campaignId: string, rawBody: unknown, db: PrismaClient = prisma) {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
  if (!campaign) return { status: "not_found" } as const;
  if (campaign.status === "canceled") return conflict("Cannot add steps to a canceled campaign");

  const { fields: body, error } = sanitizeStepBody(rawBody);
  if (error) return invalid(error);
  if (!body.subject) return invalid("subject is required");
  if (!body.html) return invalid("html is required");

  try {
    return await db.$transaction(async (tx) => {
      const allSteps = await tx.campaignStep.findMany({ where: { campaignId }, select: { id: true, ordinal: true }, orderBy: { ordinal: "asc" } });
      const problem = validateStepBody(body, { allSteps });
      if (problem) return invalid(problem);

      const triggerType = (body.triggerType || "absolute") as "absolute" | "relative_to_previous";
      const relative = triggerType === "relative_to_previous";
      const step = await tx.campaignStep.create({
        data: {
          campaignId,
          ordinal: (allSteps.at(-1)?.ordinal ?? 0) + 1,
          name: body.name || null,
          subject: body.subject!,
          fromName: body.fromName || "LA NETA",
          fromEmail: body.fromEmail || null,
          html: body.html!,
          variables: json(body.variables ?? []),
          staticParams: json(body.staticParams ?? {}),
          audienceFilter: json(body.audienceFilter ?? {}),
          triggerType,
          scheduledFor: relative ? null : body.scheduledFor || null,
          offsetFromStepId: relative ? body.offsetFromStepId : null,
          offsetMinutes: relative ? body.offsetMinutes : null,
          status: relative ? "waiting" : body.scheduledFor ? "scheduled" : "draft",
        },
      });
      await rollUpCampaignStatus(campaignId, tx);
      await recordAdminAction(tx, actor, {
        action: "campaign_step.create",
        targetId: step.id,
        targetType: "CampaignStep",
        details: { campaignId, ordinal: step.ordinal, triggerType },
      });
      return { status: "ok", step } as const;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return conflict("Another step was added at the same time; try again");
    }
    throw err;
  }
}

/**
 * PATCH /api/admin/campaigns/:id/steps/:stepId: in draft, scheduled or waiting.
 * Switching to absolute clears the offset (scheduledFor -> "scheduled"; a waiting step
 * -> "draft"); switching to relative clears scheduledFor and makes it "waiting".
 */
export async function updateStep(actor: AdminActor, campaignId: string, stepId: string, rawBody: unknown, db: PrismaClient = prisma) {
  const existing = await db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
  if (!existing) return { status: "not_found" } as const;
  if (!["draft", "scheduled", "waiting"].includes(existing.status)) return conflict(`Cannot edit step in status ${existing.status}`);

  const { fields: body, error } = sanitizeStepBody(rawBody);
  if (error) return invalid(error);

  const allSteps = await db.campaignStep.findMany({ where: { campaignId }, select: { id: true, ordinal: true } });
  const merged = { ...existing, ...body } as StepFields;
  // Switching to absolute drops the old offset (laneta-server rejected the switch
  // unless the body also nulled offsetFromStepId, though its code clears it right after).
  if (body.triggerType === "absolute") merged.offsetFromStepId = body.offsetFromStepId ?? null;
  const problem = validateStepBody(merged, { existingStepId: stepId, allSteps });
  if (problem) return invalid(problem);

  const data: StepFields & { status?: "draft" | "waiting" | "scheduled" } = { ...body };
  if (body.triggerType === "absolute") {
    data.offsetFromStepId = null;
    data.offsetMinutes = null;
    if (body.scheduledFor) data.status = "scheduled";
    else if (existing.status === "waiting") data.status = "draft";
  }
  if (body.triggerType === "relative_to_previous" && existing.triggerType !== "relative_to_previous") {
    data.scheduledFor = null;
    data.status = "waiting";
  }

  const step = await db.$transaction(async (tx) => {
    const s = await tx.campaignStep.update({ where: { id: stepId }, data: stepData(data) });
    await rollUpCampaignStatus(campaignId, tx);
    await recordAdminAction(tx, actor, { action: "campaign_step.update", targetId: stepId, targetType: "CampaignStep", details: { fields: Object.keys(data) } });
    return s;
  });
  return { status: "ok", step } as const;
}

/**
 * DELETE /api/admin/campaigns/:id/steps/:stepId: only a draft step. Steps that
 * pointed at it lose their offsetFromStepId; the rest are renumbered 1..N.
 */
export async function deleteStep(actor: AdminActor, campaignId: string, stepId: string, db: PrismaClient = prisma) {
  const existing = await db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
  if (!existing) return { status: "not_found" } as const;
  if (existing.status !== "draft") return conflict(`Cannot delete step in status ${existing.status}`);

  await db.$transaction(async (tx) => {
    await tx.campaignStep.delete({ where: { id: stepId } });
    const surviving = await tx.campaignStep.findMany({ where: { campaignId }, orderBy: { ordinal: "asc" }, select: { id: true, ordinal: true } });
    for (const [index, step] of surviving.entries()) {
      if (step.ordinal !== index + 1) await tx.campaignStep.update({ where: { id: step.id }, data: { ordinal: index + 1 } });
    }
    await rollUpCampaignStatus(campaignId, tx);
    await recordAdminAction(tx, actor, {
      action: "campaign_step.delete",
      targetId: stepId,
      targetType: "CampaignStep",
      details: { campaignId, ordinal: existing.ordinal },
    });
  });
  return { status: "ok" } as const;
}

/**
 * POST /api/admin/campaigns/:id/steps/reorder { stepIds }: every step, in the new
 * order. Refused once a step is sending, sent or failed.
 */
export async function reorderSteps(actor: AdminActor, campaignId: string, rawBody: unknown, db: PrismaClient = prisma) {
  const stepIds = bodyObject(rawBody).stepIds;
  if (!Array.isArray(stepIds)) return invalid("stepIds array is required");
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { id: true } });
  if (!campaign) return { status: "not_found" } as const;

  const all = await db.campaignStep.findMany({ where: { campaignId }, select: { id: true, status: true } });
  if (all.length !== stepIds.length) return invalid(`stepIds must contain all ${all.length} step(s) of the campaign`);
  const known = new Set(all.map((s) => s.id));
  for (const id of stepIds) if (!known.has(id)) return invalid(`Unknown stepId: ${id}`);
  if (new Set(stepIds).size !== stepIds.length) return invalid("stepIds must not repeat a step");
  if (all.some((s) => ["sending", "sent", "failed"].includes(s.status))) {
    return conflict("Cannot reorder once any step has run; clone the campaign instead");
  }

  await db.$transaction(async (tx) => {
    // Two phases to dodge the (campaignId, ordinal) unique: negative first, then the real ordinals.
    for (const [index, id] of (stepIds as string[]).entries()) await tx.campaignStep.update({ where: { id }, data: { ordinal: -(index + 1) } });
    for (const [index, id] of (stepIds as string[]).entries()) await tx.campaignStep.update({ where: { id }, data: { ordinal: index + 1 } });
    await recordAdminAction(tx, actor, { action: "campaign_step.reorder", targetId: campaignId, targetType: "Campaign", details: { stepIds: stepIds as string[] } });
  });
  return { status: "ok" } as const;
}

/** POST .../steps/:stepId/schedule { runAt }: absolute-trigger steps in draft or scheduled. */
export async function scheduleStep(actor: AdminActor, campaignId: string, stepId: string, rawBody: unknown, db: PrismaClient = prisma) {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
  if (!step) return { status: "not_found" } as const;
  if (step.triggerType !== "absolute") return conflict("Only absolute-trigger steps can be scheduled directly");
  if (!["draft", "scheduled"].includes(step.status)) return conflict(`Cannot schedule step in status ${step.status}`);
  const parsed = parseRunAt(rawBody, "/send-now");
  if ("status" in parsed) return parsed;

  const updated = await db.$transaction(async (tx) => {
    const s = await tx.campaignStep.update({ where: { id: stepId }, data: { status: "scheduled", scheduledFor: parsed.runAt } });
    await rollUpCampaignStatus(campaignId, tx);
    await recordAdminAction(tx, actor, {
      action: "campaign_step.schedule",
      targetId: stepId,
      targetType: "CampaignStep",
      details: { scheduledFor: parsed.runAt.toISOString() },
    });
    return s;
  });
  return { status: "ok", step: updated } as const;
}

/** POST .../steps/:stepId/unschedule: relative steps go back to "waiting", absolute ones to "draft". */
export async function unscheduleStep(actor: AdminActor, campaignId: string, stepId: string, db: PrismaClient = prisma) {
  const step = await db.campaignStep.findFirst({ where: { id: stepId, campaignId } });
  if (!step) return { status: "not_found" } as const;
  if (step.status !== "scheduled") return conflict(`Cannot unschedule step in status ${step.status}`);
  const next = step.triggerType === "relative_to_previous" ? "waiting" : "draft";
  const updated = await db.$transaction(async (tx) => {
    const s = await tx.campaignStep.update({ where: { id: stepId }, data: { status: next, scheduledFor: next === "waiting" ? step.scheduledFor : null } });
    await rollUpCampaignStatus(campaignId, tx);
    await recordAdminAction(tx, actor, { action: "campaign_step.unschedule", targetId: stepId, targetType: "CampaignStep" });
    return s;
  });
  return { status: "ok", step: updated } as const;
}

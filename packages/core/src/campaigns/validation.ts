import { isValidEmail, validateAudienceConfig, validateStepFilter, AUDIENCE_TYPES, type AudienceConfig } from "./audience";
import { emailDomain, senderAddress } from "./templates";

// Request-body rules of the campaign routes, from laneta-server routes/adminCampaigns.js
// (sanitizeCampaignBody, validateForCreate, sanitizeStepBody, validateStepBody).
// Every validator returns the first problem as laneta-server's message, or null.

export const HTML_SCRIPT_REGEX = /<script[\s>]/i;
export const STEP_TRIGGER_TYPES = ["absolute", "relative_to_previous"] as const;
export type StepTrigger = (typeof STEP_TRIGGER_TYPES)[number];

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The body as an object ({} when it is missing or not an object). */
export const bodyObject = (body: unknown): Record<string, unknown> => (isObject(body) ? body : {});

/** ISO string or Date -> { value }; null, undefined and "" clear it ({ value: null }). */
export function parseScheduledFor(raw: unknown): { value: Date | null } | { error: string } {
  if (raw === null || raw === undefined || raw === "") return { value: null };
  const date = raw instanceof Date ? raw : new Date(raw as string);
  if (Number.isNaN(date.getTime())) return { error: "scheduledFor must be a valid ISO date or null" };
  return { value: date };
}

export interface CampaignFields {
  name?: string;
  subject?: string;
  fromName?: string;
  fromEmail?: string | null;
  html?: string;
  variables?: unknown[];
  staticParams?: Record<string, unknown>;
  audienceType?: string;
  audienceConfig?: AudienceConfig;
  scheduledFor?: Date | null;
}

/** Only the known fields, with the right types; anything else is dropped. */
export function sanitizeCampaignBody(raw: unknown): { fields: CampaignFields; error?: string } {
  const body = bodyObject(raw);
  const fields: CampaignFields = {};
  if (typeof body.name === "string") fields.name = body.name.trim();
  if (typeof body.subject === "string") fields.subject = body.subject;
  if (typeof body.fromName === "string") fields.fromName = body.fromName.trim();
  if (typeof body.fromEmail === "string" || body.fromEmail === null) fields.fromEmail = body.fromEmail || null;
  if (typeof body.html === "string") fields.html = body.html;
  if (Array.isArray(body.variables)) fields.variables = body.variables;
  if (body.staticParams && typeof body.staticParams === "object") fields.staticParams = body.staticParams as Record<string, unknown>;
  if (typeof body.audienceType === "string") fields.audienceType = body.audienceType;
  if (body.audienceConfig && typeof body.audienceConfig === "object") fields.audienceConfig = body.audienceConfig as AudienceConfig;
  if ("scheduledFor" in body) {
    const parsed = parseScheduledFor(body.scheduledFor);
    if ("error" in parsed) return { fields, error: parsed.error };
    fields.scheduledFor = parsed.value;
  }
  return { fields };
}

export function validateCampaignForCreate(body: CampaignFields): string | null {
  if (!body.name) return "name is required";
  if (!body.subject) return "subject is required";
  if (!body.html) return "html is required";
  if (HTML_SCRIPT_REGEX.test(body.html)) return "html must not contain <script> tags";
  if (!body.audienceType) return "audienceType is required";
  if (!(AUDIENCE_TYPES as readonly string[]).includes(body.audienceType)) return "audienceType must be segment, filter, or email_list";
  return validateAudienceConfig(body.audienceType, body.audienceConfig ?? {});
}

export interface StepFields {
  name?: string | null;
  subject?: string;
  fromName?: string;
  fromEmail?: string | null;
  html?: string;
  variables?: unknown[];
  staticParams?: Record<string, unknown>;
  audienceFilter?: Record<string, unknown>;
  triggerType?: string;
  scheduledFor?: Date | null;
  offsetFromStepId?: string | null;
  offsetMinutes?: number | null;
}

export function sanitizeStepBody(raw: unknown): { fields: StepFields; error?: string } {
  const body = bodyObject(raw);
  const fields: StepFields = {};
  if (typeof body.name === "string" || body.name === null) fields.name = body.name || null;
  if (typeof body.subject === "string") fields.subject = body.subject;
  if (typeof body.fromName === "string") fields.fromName = body.fromName.trim();
  if (typeof body.fromEmail === "string" || body.fromEmail === null) fields.fromEmail = body.fromEmail || null;
  if (typeof body.html === "string") fields.html = body.html;
  if (Array.isArray(body.variables)) fields.variables = body.variables;
  if (body.staticParams && typeof body.staticParams === "object") fields.staticParams = body.staticParams as Record<string, unknown>;
  if (body.audienceFilter && typeof body.audienceFilter === "object") fields.audienceFilter = body.audienceFilter as Record<string, unknown>;
  if (typeof body.triggerType === "string") fields.triggerType = body.triggerType;
  if ("scheduledFor" in body) {
    const parsed = parseScheduledFor(body.scheduledFor);
    if ("error" in parsed) return { fields, error: parsed.error };
    fields.scheduledFor = parsed.value;
  }
  if (typeof body.offsetFromStepId === "string" || body.offsetFromStepId === null) fields.offsetFromStepId = body.offsetFromStepId || null;
  if (typeof body.offsetMinutes === "number" || body.offsetMinutes === null) fields.offsetMinutes = body.offsetMinutes ?? null;
  return { fields };
}

/**
 * A step body against the campaign's steps: relative_to_previous needs an
 * offsetFromStepId of a step in the same campaign (an earlier one when editing, never
 * itself) and offsetMinutes > 0; absolute can't have an offsetFromStepId.
 */
export function validateStepBody(
  body: StepFields,
  ctx: { existingStepId?: string; allSteps: { id: string; ordinal: number }[] },
): string | null {
  if (body.html && HTML_SCRIPT_REGEX.test(body.html)) return "html must not contain <script> tags";
  if (body.audienceFilter) {
    const problem = validateStepFilter(body.audienceFilter);
    if (problem) return problem;
  }
  if (body.triggerType && !(STEP_TRIGGER_TYPES as readonly string[]).includes(body.triggerType)) {
    return `triggerType must be one of: ${STEP_TRIGGER_TYPES.join(", ")}`;
  }
  if (body.triggerType === "relative_to_previous") {
    if (!body.offsetFromStepId) return "relative_to_previous requires offsetFromStepId";
    if (typeof body.offsetMinutes !== "number" || body.offsetMinutes <= 0) return "relative_to_previous requires offsetMinutes > 0";
    const parent = ctx.allSteps.find((s) => s.id === body.offsetFromStepId);
    if (!parent) return `offsetFromStepId ${body.offsetFromStepId} not found in this campaign`;
    if (parent.id === ctx.existingStepId) return "A step cannot reference itself";
    if (ctx.existingStepId) {
      const me = ctx.allSteps.find((s) => s.id === ctx.existingStepId);
      if (me && parent.ordinal >= me.ordinal) return "offsetFromStepId must reference a step with a smaller ordinal";
    }
  }
  if (body.triggerType === "absolute" && body.offsetFromStepId) return "offsetFromStepId is only valid when triggerType=relative_to_previous";
  return null;
}

/** null when `email` is a plausible address; else the message of the test-send routes. */
export function validateTestEmail(email: unknown): string | null {
  if (!email || typeof email !== "string") return "email is required";
  if (!isValidEmail(email)) return "email is invalid";
  return null;
}

/**
 * fromEmail must be a valid address on the sending domain (the domain of EMAIL_FROM):
 * Resend refuses any other domain, which laneta-server only found out when every email
 * of the send failed. null when fine (or not given).
 */
export function validateFromEmail(fromEmail: string | null | undefined, defaultFrom: string): string | null {
  if (!fromEmail) return null;
  if (!isValidEmail(fromEmail)) return "fromEmail is not a valid email address";
  const allowed = emailDomain(senderAddress(defaultFrom));
  if (allowed && emailDomain(fromEmail) !== allowed) return `fromEmail must use the sending domain @${allowed}`;
  return null;
}

/** A schedule time must be in the future (laneta-server accepted a past one on create and edit). */
export function validateFutureDate(date: Date | null | undefined, field = "scheduledFor", now = Date.now()): string | null {
  if (!date) return null;
  return date.getTime() <= now ? `${field} must be in the future` : null;
}

import { isValidEmail, isValidSenderEmail, validateAudienceConfig, validateStepFilter, AUDIENCE_TYPES, type AudienceConfig } from "./audience";
import { emailDomain, senderAddress } from "./templates";

// Request-body rules of the campaign routes, from laneta-server routes/adminCampaigns.js
// (sanitizeCampaignBody, validateForCreate, sanitizeStepBody, validateStepBody).
// Every validator returns the first problem as laneta-server's message, or null.

/**
 * Active content an email never needs, refused in campaign and step html: script, frame
 * and object tags, inline event handlers (onerror=, onload=…) and javascript: URLs. Mail
 * clients strip them anyway; the admin preview would run them. (laneta-server only
 * checked `<script ` and `<script>`, which `<script/src=…>` gets past.)
 */
const UNSAFE_HTML: [RegExp, string][] = [
  [/<\s*(script|iframe|frame|frameset|object|embed|applet)\b/i, "html must not contain <$1> tags"],
  [/<[^>]*[\s"'/]on[a-z]+\s*=/i, "html must not contain inline event handlers (on…=)"],
  [/(href|src|action|formaction|xlink:href)\s*=\s*["']?\s*(javascript|vbscript|data:text\/html)/i, "html must not contain javascript: URLs"],
];

/** null when the html has no active content, else the problem. */
export function unsafeHtmlProblem(html: string): string | null {
  for (const [pattern, message] of UNSAFE_HTML) {
    const match = pattern.exec(html);
    if (match) return message.replace("$1", (match[1] ?? "").toLowerCase());
  }
  return null;
}

/** Longest offset of a relative step: one year, in minutes. */
export const MAX_OFFSET_MINUTES = 525_600;
export const STEP_TRIGGER_TYPES = ["absolute", "relative_to_previous"] as const;
export type StepTrigger = (typeof STEP_TRIGGER_TYPES)[number];

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The body as an object ({} when it is missing or not an object). */
export const bodyObject = (body: unknown): Record<string, unknown> => (isObject(body) ? body : {});

/** An ISO date-time with its offset: Z or ±hh:mm (without one it would be read in the server's time zone). */
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** ISO string or Date -> { value }; null, undefined and "" clear it ({ value: null }). */
export function parseScheduledFor(raw: unknown, field = "scheduledFor"): { value: Date | null } | { error: string } {
  if (raw === null || raw === undefined || raw === "") return { value: null };
  const date = raw instanceof Date ? raw : new Date(typeof raw === "string" ? raw.trim() : (raw as string));
  if (Number.isNaN(date.getTime())) return { error: `${field} must be a valid ISO date or null` };
  if (!(raw instanceof Date) && (typeof raw !== "string" || !ISO_WITH_OFFSET.test(raw.trim()))) {
    return { error: `${field} must be an ISO date-time with a time zone (e.g. 2026-12-15T18:00:00Z) or null` };
  }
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

/** An edit can't empty what a campaign needs to be sent (create requires them). */
export function validateCampaignForUpdate(body: CampaignFields): string | null {
  for (const key of ["name", "subject", "html"] as const) {
    if (key in body && !body[key]?.trim()) return `${key} can't be empty`;
  }
  if (body.html) return unsafeHtmlProblem(body.html);
  return null;
}

export function validateCampaignForCreate(body: CampaignFields): string | null {
  if (!body.name) return "name is required";
  if (!body.subject) return "subject is required";
  if (!body.html) return "html is required";
  const htmlProblem = unsafeHtmlProblem(body.html);
  if (htmlProblem) return htmlProblem;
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
  for (const key of ["subject", "html"] as const) {
    if (key in body && !body[key]?.trim()) return `${key} can't be empty`;
  }
  if (body.html) {
    const htmlProblem = unsafeHtmlProblem(body.html);
    if (htmlProblem) return htmlProblem;
  }
  // (<= 0 keeps laneta-server's message below.)
  if (body.offsetMinutes != null && body.offsetMinutes > 0 && (!Number.isInteger(body.offsetMinutes) || body.offsetMinutes > MAX_OFFSET_MINUTES)) {
    return `offsetMinutes must be a whole number of minutes from 1 to ${MAX_OFFSET_MINUTES}`;
  }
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
  if (!isValidSenderEmail(fromEmail)) return "fromEmail is not a valid email address";
  const allowed = emailDomain(senderAddress(defaultFrom));
  if (allowed && emailDomain(fromEmail) !== allowed) return `fromEmail must use the sending domain @${allowed}`;
  return null;
}

/** A schedule time must be in the future (laneta-server accepted a past one on create and edit). */
export function validateFutureDate(date: Date | null | undefined, field = "scheduledFor", now = Date.now()): string | null {
  if (!date) return null;
  return date.getTime() <= now ? `${field} must be in the future` : null;
}

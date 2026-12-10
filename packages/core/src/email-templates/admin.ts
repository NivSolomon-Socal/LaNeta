import { prisma, type EmailTemplate, type EmailTemplateType, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";

// Admin side of the email template overrides, ported from laneta-server
// routes/adminEmailTemplates.js. Callers invalidate the template cache after a
// successful change (see clearOverrideCache).

/** The types the admin routes accept (laneta-server's list; it doesn't include rewards_program). */
export const EMAIL_TEMPLATE_TYPES = [
  "hot_game_alert",
  "odds_movement_alert",
  "weekly_digest",
  "promotion",
  "system",
  "welcome",
  "testimonial",
  "admin_new_user",
] as const satisfies readonly EmailTemplateType[];

export function isEmailTemplateType(value: string): value is (typeof EMAIL_TEMPLATE_TYPES)[number] {
  return (EMAIL_TEMPLATE_TYPES as readonly string[]).includes(value);
}

export function listEmailTemplates(db: PrismaClient = prisma) {
  return db.emailTemplate.findMany({ orderBy: { type: "asc" } });
}

export function getEmailTemplate(type: EmailTemplateType, db: PrismaClient = prisma) {
  return db.emailTemplate.findUnique({ where: { type } });
}

const NULLABLE_FIELDS = ["introHtml", "outroHtml", "ctaText", "ctaUrl"] as const;

export type SaveTemplateResult =
  | { status: "ok"; template: EmailTemplate }
  | { status: "system_html" }
  | { status: "subject_required" };

/**
 * PUT body: { subject?, introHtml?, outroHtml?, ctaText?, ctaUrl?, htmlContent?, isActive? }
 * (strings, or null to clear the nullable ones). Unknown or mistyped fields are ignored.
 * Creates the row when none exists (then `subject` is required, and `name` / `isSystem` are read).
 * On system templates htmlContent can't be set: the body is code-controlled.
 */
export async function saveEmailTemplate(
  actor: AdminActor,
  type: EmailTemplateType,
  input: unknown,
  db: PrismaClient = prisma,
): Promise<SaveTemplateResult> {
  const body = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;

  return db.$transaction(async (tx): Promise<SaveTemplateResult> => {
    const existing = await tx.emailTemplate.findUnique({ where: { type } });

    const data: {
      subject?: string;
      introHtml?: string | null;
      outroHtml?: string | null;
      ctaText?: string | null;
      ctaUrl?: string | null;
      htmlContent?: string | null;
      isActive?: boolean;
    } = {};
    if (typeof body.subject === "string") data.subject = body.subject;
    for (const field of NULLABLE_FIELDS) {
      const value = body[field];
      if (typeof value === "string" || value === null) data[field] = value;
    }
    if (typeof body.isActive === "boolean") data.isActive = body.isActive;

    const isSystem = existing?.isSystem === true;
    if (isSystem && body.htmlContent !== undefined) return { status: "system_html" };
    if (!isSystem && (typeof body.htmlContent === "string" || body.htmlContent === null)) data.htmlContent = body.htmlContent;

    let template: EmailTemplate;
    if (existing) {
      template = await tx.emailTemplate.update({ where: { type }, data });
    } else {
      if (!data.subject) return { status: "subject_required" };
      template = await tx.emailTemplate.create({
        data: {
          type,
          name: typeof body.name === "string" && body.name ? body.name : type,
          subject: data.subject,
          htmlContent: data.htmlContent || null,
          introHtml: data.introHtml || null,
          outroHtml: data.outroHtml || null,
          ctaText: data.ctaText || null,
          ctaUrl: data.ctaUrl || null,
          isActive: data.isActive ?? true,
          isSystem: body.isSystem === true,
        },
      });
    }
    await recordAdminAction(tx, actor, {
      action: "email_template.update",
      targetId: template.id,
      targetType: "EmailTemplate",
      details: { type, fields: Object.keys(data) },
    });
    return { status: "ok", template };
  });
}

export type DeleteTemplateResult = { status: "ok" } | { status: "not_found" } | { status: "system" };

/** System templates can't be deleted, only reset. */
export async function deleteEmailTemplate(
  actor: AdminActor,
  type: EmailTemplateType,
  db: PrismaClient = prisma,
): Promise<DeleteTemplateResult> {
  return db.$transaction(async (tx): Promise<DeleteTemplateResult> => {
    const template = await tx.emailTemplate.findUnique({ where: { type } });
    if (!template) return { status: "not_found" };
    if (template.isSystem) return { status: "system" };
    await tx.emailTemplate.delete({ where: { type } });
    await recordAdminAction(tx, actor, {
      action: "email_template.delete",
      targetId: template.id,
      targetType: "EmailTemplate",
      details: { type },
    });
    return { status: "ok" };
  });
}

export type ResetTemplateResult =
  | { status: "ok"; template: EmailTemplate }
  | { status: "not_found" }
  | { status: "not_system" };

/** Clears the intro, outro and CTA overrides of a system template, restoring the code defaults. */
export async function resetEmailTemplate(
  actor: AdminActor,
  type: EmailTemplateType,
  db: PrismaClient = prisma,
): Promise<ResetTemplateResult> {
  return db.$transaction(async (tx): Promise<ResetTemplateResult> => {
    const existing = await tx.emailTemplate.findUnique({ where: { type } });
    if (!existing) return { status: "not_found" };
    if (!existing.isSystem) return { status: "not_system" };
    const template = await tx.emailTemplate.update({
      where: { type },
      data: { introHtml: null, outroHtml: null, ctaText: null, ctaUrl: null },
    });
    await recordAdminAction(tx, actor, {
      action: "email_template.reset",
      targetId: template.id,
      targetType: "EmailTemplate",
      details: { type },
    });
    return { status: "ok", template };
  });
}

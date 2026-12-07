import { prisma, type EmailTemplateType, type PrismaClient } from "@laneta/db";

/**
 * Subject for a system email: the admin-edited subject from EmailTemplate when the
 * row exists, is active and has a non-empty subject; otherwise `fallback`.
 * A database error also falls back, so an email is never blocked by its override
 * (same as laneta-server resolveSubject).
 *
 * Not ported yet: laneta-server cached the row in Redis for 60s. Signups are rare
 * enough to read it each time; caching comes with the admin template editor.
 */
export async function resolveSubject(
  type: EmailTemplateType,
  fallback: string,
  db: PrismaClient = prisma,
): Promise<string> {
  try {
    const template = await db.emailTemplate.findUnique({
      where: { type },
      select: { subject: true, isActive: true },
    });
    if (template?.isActive && template.subject.trim()) return template.subject;
  } catch (error) {
    console.warn(`[email] subject override for ${type} unavailable, using the default:`, (error as Error).message);
  }
  return fallback;
}

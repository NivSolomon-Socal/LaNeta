import { isIP } from "node:net";
import { recordAdminAction, type AdminAction, type AdminActor } from "@laneta/core/admin";
import type { Prisma, PrismaClient } from "@laneta/db";
import type { AuthContext } from "./auth";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "./rate-limit";

export const ADMIN_ROLES = ["admin", "superadmin"] as const;
export const SUPERADMIN = ["superadmin"] as const;

/**
 * The audit-log actor: our user id (null for internal API key requests, as in
 * laneta-server) and the client IP (see `auditIp`).
 */
export function adminActor(req: Request, auth: AuthContext): AdminActor {
  return {
    adminId: auth.kind === "user" ? auth.user.id : null,
    ipAddress: auditIp(req),
  };
}

/**
 * Writes AuditLog rows for one signed-in admin's request, in `db` (pass the
 * change's transaction so both commit together). For the admin routes whose
 * wrappers live outside this file: the rewards routes (`lib/rewards-admin.ts`
 * `rewardsAudit`) and the Tremendous payout routes (`lib/tremendous-admin.ts`
 * `tremendousAdminAudit.write`), which hand laneta-server's logAdminAction
 * entries to a no-op hook until this is wired in.
 */
export function adminAuditWriter(req: Request, adminId: string) {
  const actor: AdminActor = { adminId, ipAddress: auditIp(req) };
  return (db: PrismaClient | Prisma.TransactionClient, action: AdminAction) => recordAdminAction(db, actor, action);
}

const MAX_IP_LENGTH = 64;

function validIp(value: string | null | undefined): string | null {
  const ip = value?.trim();
  return ip && ip.length <= MAX_IP_LENGTH && isIP(ip) ? ip : null;
}

/**
 * The client's exact address, by the same rule as the rate limiter's `clientIp`:
 * X-Real-IP, which Railway's edge sets. X-Forwarded-For's first entries are
 * written by the client, so they are never used: in production it is ignored,
 * elsewhere (local runs, other proxies) its last entry is the fallback.
 * Null when there's no valid address.
 */
export function auditIp(req: Request): string | null {
  const realIp = validIp(req.headers.get("x-real-ip"));
  if (realIp) return realIp;
  if (process.env.NODE_ENV === "production") return null;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return validIp(forwarded?.at(-1));
}

type AdminAuth = Extract<AuthContext, { kind: "user" | "internal" }>;
type AdminHandler = (req: Request, auth: AdminAuth, ctx: { params: Promise<Record<string, string | string[]>> }) => Promise<Response>;

/**
 * laneta-server's sensitive limit (10 a minute) for admin actions (role changes,
 * deletes). Use inside withRole, so only signed-in staff are counted: per admin,
 * not per IP, so admins behind one office IP don't share it. Internal API key
 * calls aren't counted, as in proxy.ts.
 *
 * Admin actions have their own bucket (`admin:<id>`), apart from the same admin's
 * player-side sensitive requests (`user:<id>`, e.g. PATCH /api/user/me), so editing
 * their own profile and moderating users don't use up each other's limit.
 */
export const adminRateLimitKey = (userId: string) => `admin:${userId}`;

export function withAdminRateLimit(handler: AdminHandler): AdminHandler {
  return async (req, auth, ctx) => {
    const key = auth.kind === "user" ? adminRateLimitKey(auth.user.id) : null;
    const { blocked, headers } = await checkRateLimit(req, RATE_LIMITS.sensitive, key);
    if (blocked) return blocked;
    return withHeaders(await handler(req, auth, ctx), headers);
  };
}

export function csvResponse(csv: string, filename: string): Response {
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
    },
  });
}

/** The JSON body, or null when it is missing or not JSON (validation then rejects it). */
export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

export async function routeId(ctx: { params: Promise<Record<string, string | string[]>> }): Promise<string> {
  const { id } = await ctx.params;
  return typeof id === "string" ? id : "";
}

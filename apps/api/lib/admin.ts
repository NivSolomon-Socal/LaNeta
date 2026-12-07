import type { AdminActor } from "@laneta/core/admin";
import type { AuthContext } from "./auth";

export const ADMIN_ROLES = ["admin", "superadmin"] as const;
export const SUPERADMIN = ["superadmin"] as const;

/**
 * The audit-log actor: our user id (null for internal API key requests, as in
 * laneta-server) and the client IP, the first x-forwarded-for hop set by the
 * Railway proxy.
 */
export function adminActor(req: Request, auth: AuthContext): AdminActor {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    adminId: auth.kind === "user" ? auth.user.id : null,
    ipAddress: forwarded || req.headers.get("x-real-ip") || null,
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

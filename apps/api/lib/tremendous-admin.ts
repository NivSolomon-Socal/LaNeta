import { isTremendousEnabled, TremendousError } from "@laneta/core/tremendous";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

/**
 * Shared wrapper for the Tremendous admin routes under /api/admin/rewards
 * (laneta-server routes/adminRewards.js): admin or superadmin, optionally the
 * "sensitive" limit (10 a minute, counted per admin) and the TREMENDOUS_ENABLED
 * switch, and one place that turns errors into `{ success: false, error }`.
 */
export const ADMIN_ROLES = ["admin", "superadmin"] as const;

export interface AdminCall {
  req: Request;
  /** The signed-in admin's id. */
  adminId: string;
  params: Record<string, string | string[]>;
}

interface Options {
  /** Count the call against the sensitive limit (admin actions that change something). */
  sensitive?: boolean;
  /** Refuse with 503 `tremendous_disabled` unless TREMENDOUS_ENABLED is "true", read on each request. */
  requiresEnabled?: boolean;
}

/**
 * laneta-server: 503 `{ success: false, error: "Tremendous integration is currently
 * disabled", code: "tremendous_disabled" }`. Player claims aren't gated, so
 * switching it off pauses payouts while claims pile up as `claimed`.
 */
export function tremendousDisabled(): Response {
  return Response.json(
    { success: false, error: "Tremendous integration is currently disabled", code: "tremendous_disabled" },
    { status: 503 },
  );
}

/**
 * A TremendousError answers with its own status and message (and Tremendous's
 * body as `details`, when there is one), like laneta-server. Anything else is a
 * 500 with a generic message: laneta-server sent every error's raw message,
 * as 400 by default.
 */
export function tremendousErrorResponse(error: unknown, route: string): Response {
  if (error instanceof TremendousError) {
    const body: { success: false; error: string; details?: unknown } = { success: false, error: error.message };
    if (error.details !== undefined && error.details !== null) body.details = error.details;
    return Response.json(body, { status: error.statusCode });
  }
  console.error(`[${route}] failed:`, error);
  return jsonError(500, "Internal server error");
}

/** The JSON body, `{}` when there is none, or null when it isn't valid JSON. */
export async function readOptionalJson(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

export function adminRoute(route: string, options: Options, handler: (call: AdminCall) => Promise<Response>) {
  return withRole(ADMIN_ROLES, async (req, auth, ctx) => {
    if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
    let headers: Record<string, string> = {};
    if (options.sensitive) {
      const limit = await checkRateLimit(req, RATE_LIMITS.sensitive, `user:${auth.user.id}`);
      if (limit.blocked) return limit.blocked;
      headers = limit.headers;
    }
    if (options.requiresEnabled && !isTremendousEnabled()) return withHeaders(tremendousDisabled(), headers);
    try {
      const response = await handler({ req, adminId: auth.user.id, params: await ctx.params });
      return withHeaders(response, headers);
    } catch (error) {
      return withHeaders(tremendousErrorResponse(error, route), headers);
    }
  });
}

/** `:id` of the claim (a UserStation) from the route params. */
export function claimId(params: AdminCall["params"]): string {
  const id = params.id;
  return typeof id === "string" ? id : "";
}

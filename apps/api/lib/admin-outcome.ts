import { jsonError } from "./http";

type Ctx = { params: Promise<Record<string, string | string[]>> };

/** A route param as a string ("" when missing). */
export async function routeParam(ctx: Ctx, name: string): Promise<string> {
  const value = (await ctx.params)[name];
  return typeof value === "string" ? value : "";
}

/** What the internal API key can't do: own a campaign or segment. */
export const NEEDS_ADMIN_USER = "A signed-in admin is required (the internal API key has no user to own this)";

/**
 * The error response of a campaign/segment service outcome (invalid -> 400,
 * no_admin -> 400, not_found -> 404 with `notFound`, conflict and name_taken -> 409,
 * send_failed -> 502), or null when the outcome is a success the route answers itself.
 */
export function outcomeError(result: { status: string; error?: string; what?: string }, notFound: string): Response | null {
  switch (result.status) {
    case "invalid":
      return jsonError(400, result.error ?? "Invalid request");
    case "no_admin":
      return jsonError(400, NEEDS_ADMIN_USER);
    case "not_found":
      return jsonError(404, result.what ? `${result.what} not found` : notFound);
    case "conflict":
    case "name_taken":
      return jsonError(409, result.error ?? "Conflict");
    case "send_failed":
      return jsonError(502, result.error ?? "Failed to send");
    default:
      return null;
  }
}

import { unsubscribeUser } from "@laneta/core/email";
import { jsonError } from "@/lib/http";
import { trackUnsubscribe } from "@/lib/analytics-email";

export const dynamic = "force-dynamic";

/**
 * POST /api/unsubscribe { uid, token } — the one-click unsubscribe behind the link in
 * every email's footer (the client's /unsubscribe page posts here). Public: no sign-in,
 * the HMAC token (UNSUBSCRIBE_SECRET) proves the link is ours. Covered by the general
 * /api rate limit in proxy.ts.
 *
 * Same statuses as laneta-server's routes/unsubscribe.js: 400 missing uid or token,
 * 403 invalid token, 404 user not found (now also a soft-deleted user), 200
 * { success: true }, 500 on an unexpected error. New: 400 when the body isn't JSON.
 */
export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "Request body must be JSON");
  }

  const { uid, token } = (body ?? {}) as { uid?: unknown; token?: unknown };
  if (typeof uid !== "string" || typeof token !== "string" || !uid || !token) {
    return jsonError(400, "Missing uid or token");
  }

  try {
    const result = await unsubscribeUser(uid, token);
    if (result.status === "invalid_token") return jsonError(403, "Invalid token");
    if (result.status === "not_found") return jsonError(404, "User not found");

    console.info(`[unsubscribe] user ${result.userId} unsubscribed via link`);
    trackUnsubscribe(result.userId);
    return Response.json({ success: true });
  } catch (error) {
    console.error(`[unsubscribe] error for uid ${uid}:`, error);
    return jsonError(500, "Internal server error");
  }
}

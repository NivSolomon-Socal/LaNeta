// JSON error body matching laneta-server's { success: false, error } responses.
export function jsonError(status: number, error: string): Response {
  return Response.json({ success: false, error }, { status });
}

/**
 * 400 for invalid input. `error` is the first problem (what laneta-server
 * returned, so existing clients keep working); `details` lists all of them.
 */
export function validationError(details: string[]): Response {
  return Response.json({ success: false, error: details[0], details }, { status: 400 });
}

/** The parsed JSON body, or { ok: false } when the body isn't valid JSON. */
export async function readJson(req: Request): Promise<{ ok: true; body: unknown } | { ok: false }> {
  try {
    return { ok: true, body: await req.json() };
  } catch {
    return { ok: false };
  }
}

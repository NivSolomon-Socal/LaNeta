// JSON error body matching laneta-server's { success: false, error } responses.
export function jsonError(status: number, error: string): Response {
  return Response.json({ success: false, error }, { status });
}

import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Any /api path no route matches: JSON 404 instead of Next.js's HTML page.
 * Every real route is more specific, so it always wins over this catch-all.
 * Every method, OPTIONS and HEAD included, so Next.js answers none of them itself.
 * laneta-server answered "Route not found: <url>"; the URL isn't echoed back.
 */
function notFound(): Response {
  return jsonError(404, "Route not found");
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const HEAD = notFound;
export const OPTIONS = notFound;

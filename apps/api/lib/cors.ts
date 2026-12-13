// CORS for the browser apps (player app, admin). laneta-server allowed the origins in
// ALLOWED_ORIGINS (comma separated) and fell back to this list; same rules here.
const DEFAULT_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
  "https://laneta.up.railway.app",
  "https://applaneta.up.railway.app",
  "https://app.laneta.ai",
  "https://api.applaneta.ai",
  "https://admin.laneta.ai",
  "https://laneta-server.up.railway.app",
  "https://laneta-server-production.up.railway.app",
  "https://laneta-admin-development.up.railway.app",
];

const METHODS = "GET, POST, PUT, DELETE, OPTIONS, PATCH";
const ALLOWED_HEADERS = "Content-Type, Authorization, X-API-Key, X-Requested-With, Accept, Origin";
const PREFLIGHT_MAX_AGE_SECONDS = "600";

/** The origins allowed to call the API from a browser: `ALLOWED_ORIGINS` if set, else the default list. */
export function allowedOrigins(env: string | undefined = process.env.ALLOWED_ORIGINS): Set<string> {
  const configured = env
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return new Set(configured && configured.length > 0 ? configured : DEFAULT_ORIGINS);
}

/**
 * Headers for a response to a request from `origin`, or none when there is no Origin
 * (server-to-server, curl) or it isn't allowed: the browser then blocks the response.
 * `Vary: Origin` is always sent so a cache never serves one origin's headers to another.
 */
export function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = { Vary: "Origin" };
  if (origin && allowedOrigins().has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
}

/** True for a browser's preflight: OPTIONS with `Access-Control-Request-Method`. */
export function isPreflight(req: Request): boolean {
  return req.method === "OPTIONS" && req.headers.has("access-control-request-method");
}

/** The answer to a preflight: 204 with the allowed methods and headers, or 403 for an origin that isn't allowed. */
export function preflightResponse(req: Request): Response {
  const headers = corsHeaders(req.headers.get("origin"));
  if (!headers["Access-Control-Allow-Origin"]) {
    return Response.json({ success: false, error: "Not allowed by CORS" }, { status: 403, headers });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...headers,
      "Access-Control-Allow-Methods": METHODS,
      "Access-Control-Allow-Headers": ALLOWED_HEADERS,
      "Access-Control-Max-Age": PREFLIGHT_MAX_AGE_SECONDS,
    },
  });
}

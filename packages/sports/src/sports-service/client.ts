import { SportsError } from "../errors";
import type { SportsBody } from "../provider";

/**
 * HTTP client for the La Neta sports service ("sports events and odds API",
 * see its integration.md): every call sends our X-API-Key, and the service's
 * errors become a SportsError with the status our API should use.
 */

export interface SportsServiceClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Default timeout per call (ms). */
  timeoutMs?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

export type Query = Record<string, string | undefined>;

export interface SportsServiceClient {
  get(path: string, query?: Query, options?: { timeoutMs?: number }): Promise<SportsBody>;
  /** A POST without a body (the service's operations endpoints). */
  post(path: string, query?: Query, options?: { timeoutMs?: number }): Promise<SportsBody>;
}

// The service sends `error` as an object ({ message, source, details }) and, on
// two endpoints, as a plain string. `details` (the query it sent its vendor) is
// deliberately dropped.
function readError(body: unknown): { message?: string; source?: string } {
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error === "string") return { message: error };
  if (error && typeof error === "object") {
    const { message, source } = error as { message?: unknown; source?: unknown };
    return {
      message: typeof message === "string" ? message : undefined,
      source: typeof source === "string" ? source : undefined,
    };
  }
  return {};
}

export function createSportsServiceClient(options: SportsServiceClientOptions): SportsServiceClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const defaultTimeout = options.timeoutMs ?? 15_000;

  async function call(method: "GET" | "POST", path: string, query: Query, timeoutMs: number): Promise<SportsBody> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value);
    const url = `${base}${path}${params.size ? `?${params}` : ""}`;

    let res: Response;
    let text: string;
    try {
      res = await doFetch(url, {
        method,
        headers: { "X-API-Key": options.apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch {
      throw new SportsError(503, "Sports service is not responding");
    }

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new SportsError(502, "Invalid response from sports service", { upstreamStatus: res.status });
    }

    if (res.ok && (body as { success?: unknown } | null)?.success === true) return body as SportsBody;

    // The upstream's message and source go to our logs only: they can name a vendor.
    const { message, source } = readError(body);
    const [status, publicMessage, extra] = publicError(res);
    throw new SportsError(status, publicMessage, { source, upstreamStatus: res.status, upstreamMessage: message, ...extra });
  }

  return {
    get: (path, query = {}, { timeoutMs = defaultTimeout } = {}) => call("GET", path, query, timeoutMs),
    post: (path, query = {}, { timeoutMs = defaultTimeout } = {}) => call("POST", path, query, timeoutMs),
  };
}

const DEFAULT_RETRY_AFTER_SECONDS = 30;

/** Retry-After in seconds (the header may also be an HTTP date). */
function retryAfterOf(res: Response): number {
  const header = res.headers.get("retry-after")?.trim();
  if (header) {
    const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 3_600);
  }
  return DEFAULT_RETRY_AFTER_SECONDS;
}

/**
 * Status and message our API answers with for a failed upstream response.
 * Our routes validate every input before calling the service, so a 4xx other
 * than 404/501 means our request or our configuration was wrong (502), not the
 * caller's. Upstream 5xx are reported as 502/503 (our server didn't fail).
 */
function publicError(res: Response): [number, string, { retryAfter?: number }?] {
  switch (res.status) {
    case 401:
    case 403:
      // Our key, not the caller's request.
      return [502, "Sports service rejected the API key"];
    case 404:
      return [404, "Not found"];
    case 429:
      // Our traffic as a whole hit the service's limit.
      return [503, "Sports service is busy, try again shortly", { retryAfter: retryAfterOf(res) }];
    case 501:
      return [501, "This endpoint is not available for this vendor"];
    case 503:
      return [503, "Sports service is unavailable, try again shortly", { retryAfter: retryAfterOf(res) }];
  }
  if (res.ok || res.status >= 500) return [502, "Invalid response from sports service"];
  return [502, "Sports service rejected the request"];
}

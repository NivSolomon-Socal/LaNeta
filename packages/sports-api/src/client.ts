/**
 * HTTP client for the La Neta sports service ("sports events and odds API",
 * see its integration.md): every call sends the caller's X-API-Key, and the
 * service's errors become a SportsApiError with the status our API should use.
 */

export type Vendor = "caliente" | "zinx";
export const VENDORS: readonly Vendor[] = ["caliente", "zinx"];

/** A successful response body: `{ success: true, ... }` as the service sent it. */
export type SportsApiBody = { success: true; [key: string]: unknown };

/** A failed call. `status` is what our API should answer with. */
export class SportsApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** "Caliente API" etc. when the failure came from a vendor's feed. */
    readonly source: string | null = null,
    /** The service's own HTTP status (for logs). */
    readonly upstreamStatus: number | null = null,
  ) {
    super(message);
    this.name = "SportsApiError";
  }
}

export interface SportsApiClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Default timeout per call (ms). */
  timeoutMs?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

export type Query = Record<string, string | undefined>;

export interface SportsApiClient {
  get(path: string, query?: Query, options?: { timeoutMs?: number }): Promise<SportsApiBody>;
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

export function createSportsApiClient(options: SportsApiClientOptions): SportsApiClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const defaultTimeout = options.timeoutMs ?? 15_000;

  return {
    async get(path, query = {}, { timeoutMs = defaultTimeout } = {}) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value);
      const url = `${base}${path}${params.size ? `?${params}` : ""}`;

      let res: Response;
      let text: string;
      try {
        res = await doFetch(url, {
          headers: { "X-API-Key": options.apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await res.text();
      } catch {
        throw new SportsApiError(503, "Sports service is not responding");
      }

      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new SportsApiError(502, "Invalid response from sports service", null, res.status);
      }

      if (res.ok && (body as { success?: unknown } | null)?.success === true) return body as SportsApiBody;

      const { message, source } = readError(body);
      // Our key or our traffic, not the caller's request: don't pass these through as-is.
      if (res.status === 401 || res.status === 403) {
        throw new SportsApiError(502, "Sports service rejected the API key", null, res.status);
      }
      if (res.status === 429) {
        throw new SportsApiError(503, "Sports service is busy, try again shortly", null, res.status);
      }
      if (res.ok) throw new SportsApiError(502, message ?? "Invalid response from sports service", source ?? null, res.status);
      throw new SportsApiError(res.status, message ?? `Sports service error (${res.status})`, source ?? null, res.status);
    },
  };
}

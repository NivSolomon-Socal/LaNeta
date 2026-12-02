import { parseStringPromise } from "xml2js";

/**
 * Client for Caliente's XML odds feed (`<base>/odds_feed?key=<feed key>&…`).
 * Replaces laneta-server's makeCalienteRequest: same request, same XML → JSON
 * conversion (xml2js with the same options, so the JSON shape the frontends
 * read is unchanged) and the same error statuses.
 */

/** A failed feed call. `status` is the HTTP status the API should answer with. */
export class CalienteError extends Error {
  readonly source = "Caliente API";

  constructor(
    readonly status: number,
    message: string,
    /** Caliente's own `status` attribute or HTTP status, when it sent one. */
    readonly calienteStatus: string | number | null = null,
    /** Which feed call failed (logged, never sent to clients). */
    readonly details: { request: string; params: FeedParams } | null = null,
  ) {
    super(message);
    this.name = "CalienteError";
  }
}

export type FeedParams = Record<string, string | number>;

/** The `ContentAPI` root of a feed response, as converted by xml2js. */
export type FeedResponse = { status?: string; message?: string; Sport?: unknown; [key: string]: unknown };

export interface CalienteClient {
  request(feedKey: string, params?: FeedParams, options?: { requireSportData?: boolean }): Promise<FeedResponse>;
}

export interface CalienteClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

// laneta-server's xmlToJson options.
const XML_OPTIONS = { explicitArray: false, ignoreAttrs: false, mergeAttrs: true, trim: true, normalizeTags: false };

function looksLikeXml(body: string): boolean {
  return body.trim().startsWith("<");
}

export function createCalienteClient(options: CalienteClientOptions): CalienteClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 10_000;
  const doFetch = options.fetch ?? fetch;

  return {
    async request(feedKey, params = {}, { requireSportData = false } = {}) {
      const details = { request: feedKey, params };
      const query = new URLSearchParams({ key: feedKey, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });

      let res: Response;
      let body: string;
      try {
        res = await doFetch(`${base}/odds_feed?${query}`, {
          headers: { Accept: "application/xml, application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        body = await res.text();
      } catch {
        // Timeout, DNS or connection failure.
        throw new CalienteError(503, "Caliente API is not responding", null, details);
      }

      if (!res.ok) {
        throw new CalienteError(res.status, `Caliente API error: ${res.statusText || res.status}`, res.status, details);
      }
      if (!body) throw new CalienteError(502, "No data received from Caliente API", null, details);
      if (!looksLikeXml(body)) throw new CalienteError(400, "Invalid response from Caliente API", null, details);

      let parsed: { ContentAPI?: FeedResponse } | null;
      try {
        parsed = await parseStringPromise(body, XML_OPTIONS);
      } catch (error) {
        throw new CalienteError(500, `Failed to parse XML: ${(error as Error).message}`, null, details);
      }

      const content = parsed?.ContentAPI;
      if (content?.status !== "OK") {
        throw new CalienteError(400, content?.message || "Unknown error from Caliente API", content?.status ?? null, details);
      }
      if (requireSportData && !content.Sport) {
        throw new CalienteError(400, "No sport data in response", content.status, details);
      }
      return content;
    },
  };
}

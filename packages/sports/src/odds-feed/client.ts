import { parseStringPromise } from "xml2js";
import { SportsError } from "../errors";
import { defaultSleep, isTimeout, isTransientStatus, retryAfterSeconds, retryDelayMs, type RetryOptions } from "../retry";

/**
 * Client for an odds feed served as XML over `GET <baseUrl>/odds_feed?key=<operation>&...`
 * (laneta-server's feed client, its `make…Request` function). The XML is
 * turned into JSON the way laneta-server did it (attributes merged into the
 * element, a list of one is an object), so every consumer of the feed keeps
 * reading the same shape. The feed's own messages are logged, never passed on.
 */

/** The feed's JSON tree: XML-shaped, so a list of one is an object. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Raw = any;

export interface OddsFeedClientOptions {
  baseUrl: string;
  /** Per call (ms). laneta-server used 10 s. */
  timeoutMs?: number;
  /** Extra attempts after a transient failure (network error, 429, 502-504; not a timeout). Default 2. */
  retries?: number;
  /** First wait before a retry (ms), doubled each time; a Retry-After is honoured up to `maxRetryDelayMs`. Default 300. */
  retryDelayMs?: number;
  /** Longest wait we accept (ms); a longer Retry-After ends the retrying. Default 3000. */
  maxRetryDelayMs?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
  sleep?: RetryOptions["sleep"];
  random?: RetryOptions["random"];
}

export interface OddsFeedRequestOptions {
  /** Answer 404 when the response has no `Sport`. */
  requireSport?: boolean;
}

export interface OddsFeedClient {
  /** The feed's `ContentAPI` for one operation (`status` "OK" checked). */
  request(operation: string, params?: Record<string, string>, options?: OddsFeedRequestOptions): Promise<Raw>;
}

export function createOddsFeedClient(options: OddsFeedClientOptions): OddsFeedClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return {
    async request(operation, params = {}, { requireSport = false } = {}) {
      const url = `${base}/odds_feed?${new URLSearchParams({ key: operation, ...params })}`;

      const retry: RetryOptions = {
        retries: options.retries ?? 2,
        baseDelayMs: options.retryDelayMs ?? 300,
        maxDelayMs: options.maxRetryDelayMs ?? 3_000,
        sleep: options.sleep,
        random: options.random,
      };
      const sleep = retry.sleep ?? defaultSleep;

      let res!: Response;
      let text = "";
      for (let attempt = 0; ; attempt++) {
        let retryAfter: number | null = null;
        let failure: SportsError;
        try {
          res = await doFetch(url, { headers: { Accept: "application/xml, application/json" }, signal: AbortSignal.timeout(timeoutMs) });
          text = await res.text();
          if (!isTransientStatus(res.status)) break;
          retryAfter = retryAfterSeconds(res);
          failure =
            res.status === 429
              ? new SportsError(503, "Odds feed is busy, try again shortly", { source: operation, upstreamStatus: 429, retryAfter: retryAfter ?? 30 })
              : new SportsError(503, "Odds feed is unavailable, try again shortly", { source: operation, upstreamStatus: res.status, retryAfter });
        } catch (error) {
          failure = new SportsError(503, "Odds feed is not responding", { source: operation });
          if (isTimeout(error)) throw failure;
        }
        const wait = retryDelayMs(attempt + 1, retry, retryAfter);
        if (attempt >= retry.retries || wait > retry.maxDelayMs) throw failure;
        await sleep(wait);
      }

      if (!res.ok) {
        throw new SportsError(res.status === 404 ? 404 : res.status >= 500 ? 503 : 502, res.status === 404 ? "Not found" : "Odds feed rejected the request", {
          source: operation,
          upstreamStatus: res.status,
        });
      }

      const trimmed = text.trim();
      if (!trimmed.startsWith("<")) throw new SportsError(502, "Invalid response from odds feed", { source: operation, upstreamStatus: res.status });

      let tree: Raw;
      try {
        tree = await parseStringPromise(trimmed, { explicitArray: false, mergeAttrs: true, trim: true });
      } catch {
        throw new SportsError(502, "Invalid response from odds feed", { source: operation });
      }

      const content = tree?.ContentAPI;
      if (!content || content.status !== "OK") {
        throw new SportsError(502, "Invalid response from odds feed", {
          source: operation,
          upstreamStatus: 400,
          upstreamMessage: typeof content?.message === "string" ? content.message : null,
        });
      }
      if (requireSport && !content.Sport) throw new SportsError(404, "Not found", { source: operation, upstreamStatus: 400 });
      return content;
    },
  };
}

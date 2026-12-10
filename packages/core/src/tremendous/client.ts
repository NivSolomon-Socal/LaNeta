import { getTremendousConfig } from "./config";
import { TremendousError } from "./errors";

export const REQUEST_TIMEOUT_MS = 15_000;
export const MAX_ATTEMPTS = 3;
/** Wait before attempt 2 and attempt 3, as in laneta-server. */
export const BACKOFF_MS = [500, 1000];

/** A non-2xx answer from Tremendous (after retries, when it was retryable). */
export class TremendousApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = "TremendousApiError";
    this.status = status;
    this.body = body;
  }
}

export interface TremendousClient {
  get<T = unknown>(path: string, label: string): Promise<T>;
  post<T = unknown>(path: string, body: unknown, label: string): Promise<T>;
}

export interface ClientOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** Network errors, timeouts, 429 and 5xx are worth another try; every other 4xx is final. */
export function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) return true;
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** Tremendous answers `{ errors: { message } }`; older shapes are `{ error: { message } }` and `{ message }`. */
export function errorMessage(body: unknown, status: number): string {
  const b = body as { errors?: { message?: unknown }; error?: { message?: unknown } | unknown; message?: unknown } | null;
  const candidates = [b?.errors?.message, (b?.error as { message?: unknown } | undefined)?.message, b?.error, b?.message];
  const found = candidates.find((c): c is string => typeof c === "string" && c.length > 0);
  return found ?? `HTTP ${status}`;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A small client over fetch with retries. Never logs response bodies:
 * laneta-server's axios interceptor logged every error body, which can hold
 * recipient emails. Settings are read per request.
 */
export function createTremendousClient(options: ClientOptions = {}): TremendousClient {
  const sleep = options.sleep ?? defaultSleep;

  async function attempt(method: "GET" | "POST", path: string, body: unknown): Promise<unknown> {
    const config = getTremendousConfig();
    const doFetch = options.fetch ?? globalThis.fetch;
    const response = await doFetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: "application/json",
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text.slice(0, 200) };
      }
    }
    if (!response.ok) throw new TremendousApiError(response.status, errorMessage(parsed, response.status), parsed);
    return parsed;
  }

  async function request(method: "GET" | "POST", path: string, body: unknown, label: string): Promise<unknown> {
    for (let n = 1; ; n++) {
      try {
        return await attempt(method, path, body);
      } catch (error) {
        if (error instanceof TremendousError) throw error; // our own config error
        const status = error instanceof TremendousApiError ? error.status : undefined;
        if (!isRetryableStatus(status) || n >= MAX_ATTEMPTS) {
          console.warn(`[tremendous] ${label}: ${method} ${path} failed on attempt ${n}/${MAX_ATTEMPTS} (${status ?? "network"}): ${(error as Error).message}`);
          throw error;
        }
        console.warn(`[tremendous] ${label}: attempt ${n}/${MAX_ATTEMPTS} failed (${status ?? "network"}); retrying`);
        await sleep(BACKOFF_MS[n - 1] ?? 1000);
      }
    }
  }

  return {
    get: (path, label) => request("GET", path, undefined, label) as Promise<never>,
    post: (path, body, label) => request("POST", path, body, label) as Promise<never>,
  };
}

let defaultClient: TremendousClient | undefined;

/** The shared client used when a caller passes none. */
export function getTremendousClient(): TremendousClient {
  return (defaultClient ??= createTremendousClient());
}

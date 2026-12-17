import { isAxiosError } from "axios";
import { FeatureDisabledError } from "./features";

/** The HTTP status of a failed API call, or null when there was no answer (network, CORS, a refused request). */
export function errorStatus(err: unknown): number | null {
  return isAxiosError(err) ? (err.response?.status ?? null) : null;
}

/** The API refused this admin: signed out (401) or not allowed (403). */
export function isAccessDenied(err: unknown): boolean {
  const status = errorStatus(err);
  return status === 401 || status === 403;
}

export function isForbidden(err: unknown): boolean {
  return errorStatus(err) === 403;
}

/**
 * What to tell the admin when a call failed: the API's own message (a validation
 * error, a rate limit), the reason a feature is switched off, or `fallback`.
 */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof FeatureDisabledError) return err.message;
  if (isAxiosError(err)) {
    const body = err.response?.data as { error?: unknown } | undefined;
    const status = err.response?.status ?? 0;
    // Only a 4xx carries a message meant for the admin; a 5xx body can hold internals.
    if (status >= 400 && status < 500 && typeof body?.error === "string" && body.error) return body.error;
    if (status === 429) return "Too many requests. Wait a moment and try again.";
  }
  return fallback;
}

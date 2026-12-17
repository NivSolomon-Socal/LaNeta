import { isAxiosError } from "axios";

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

/**
 * The canonical spelling of an IANA time zone ("america/mexico_city" and
 * "AMERICA/MEXICO_CITY" are both "America/Mexico_City"), or null when it isn't one.
 * Cache keys and upstream calls use this spelling, so one zone is one cache entry.
 */
export function normalizeTimeZone(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

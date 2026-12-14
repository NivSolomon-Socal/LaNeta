// Query parsing shared by the admin list endpoints, same rules as laneta-server's
// utils/adminFilters.js: invalid values are dropped, never a 400.

/** "a,b" or repeated params → values in `allowed` (any value when no list), or null when none remain. */
export function parseList<T extends string>(params: URLSearchParams, key: string, allowed?: readonly T[]): T[] | null {
  const values = params
    .getAll(key)
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
  const kept = allowed ? values.filter((v): v is T => (allowed as readonly string[]).includes(v)) : (values as T[]);
  return kept.length > 0 ? kept : null;
}

/** true/1/yes and false/0/no; anything else is "not set". */
export function parseBool(value: string | null): boolean | undefined {
  if (value === "true" || value === "1" || value === "yes") return true;
  if (value === "false" || value === "0" || value === "no") return false;
  return undefined;
}

function parseDate(value: string | null): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * from/to (any Date-parsable string; invalid ones ignored). A date-only `to`
 * (2026-12-15) includes that whole day (UTC), as a date-only `from` starts at its
 * midnight; laneta-server read it as midnight, leaving the last day out. With
 * neither, `days` (1-365) means "the last N days".
 */
export function parseDateRange(
  from: string | null,
  to: string | null,
  days?: string | null,
): { gte?: Date; lte?: Date } | null {
  const gte = parseDate(from);
  let lte = parseDate(to);
  if (lte && DATE_ONLY.test(to!.trim())) lte = new Date(lte.getTime() + 86_400_000 - 1);
  if (gte || lte) return { ...(gte && { gte }), ...(lte && { lte }) };
  if (days != null && days !== "") {
    const n = Math.min(365, Math.max(1, Number.parseInt(days, 10) || 30));
    return { gte: new Date(Date.now() - n * 86_400_000) };
  }
  return null;
}

export function parseSort<F extends string>(
  params: URLSearchParams,
  allowed: readonly F[],
  fallback: F,
): Record<F, "asc" | "desc"> {
  const sortBy = params.get("sortBy");
  const field = sortBy && (allowed as readonly string[]).includes(sortBy) ? (sortBy as F) : fallback;
  const dir = params.get("sortDir") === "asc" ? "asc" : "desc";
  return { [field]: dir } as Record<F, "asc" | "desc">;
}

export const MAX_ADMIN_PAGE_SIZE = 100;

/** page ≥ 1 (default 1); limit 1-100 (default 20). */
export function parseAdminPaging(params: URLSearchParams): { page: number; limit: number } {
  const page = Number.parseInt(params.get("page") ?? "", 10);
  const limit = Number.parseInt(params.get("limit") ?? "", 10);
  return {
    page: page >= 1 ? page : 1,
    limit: limit >= 1 ? Math.min(limit, MAX_ADMIN_PAGE_SIZE) : 20,
  };
}

export function wantsCsv(params: URLSearchParams): boolean {
  return params.get("format")?.toLowerCase() === "csv";
}

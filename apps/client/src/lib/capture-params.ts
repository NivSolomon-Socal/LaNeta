/** Query param that carries a referral code, and the localStorage key the rewards context reads it from. */
export const REF_PARAM = 'ref'
export const REF_STORAGE_KEY = 'ref'
/** A saved referral code is ignored (and removed) after this long. */
export const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** What is stored under `ref`: the code and when it was captured. */
export function serializeRef(code: string, now: number): string {
  return JSON.stringify({ code, savedAt: now })
}

/**
 * The referral code in a stored value, or null when there is none or it is older than 30 days.
 * A plain string (saved before the timestamp existed) counts as a code with no known age and
 * is kept, so a code captured by the previous version is not lost. Anything else unreadable → null.
 */
export function parseStoredRef(raw: string | null, now: number): string | null {
  if (!raw) return null
  if (!raw.startsWith('{')) return raw
  try {
    const { code, savedAt } = JSON.parse(raw) as { code?: unknown; savedAt?: unknown }
    if (typeof code !== 'string' || !code || typeof savedAt !== 'number') return null
    if (now - savedAt > REF_TTL_MS) return null
    return code
  } catch {
    return null
  }
}

/** Reads the saved referral code; an expired or unreadable value is removed. */
export function readStoredRef(
  storage: { getItem(key: string): string | null; removeItem(key: string): void },
  now: number = Date.now(),
): string | null {
  const raw = storage.getItem(REF_STORAGE_KEY)
  const code = parseStoredRef(raw, now)
  if (raw && !code) storage.removeItem(REF_STORAGE_KEY)
  return code
}

/**
 * Saves the `area` and `ref` query params of the current URL; returns the keys it saved. `ref`
 * is stored with a timestamp (see `serializeRef`); a newer link replaces an older code.
 */
export function captureParams(
  params: { get(key: string): string | null },
  storage: { setItem(key: string, value: string): void },
  now: number = Date.now(),
): string[] {
  const saved: string[] = []
  const area = params.get('area')
  if (area) {
    storage.setItem('area', area)
    saved.push('area')
  }
  const ref = params.get(REF_PARAM)?.trim()
  if (ref) {
    storage.setItem(REF_STORAGE_KEY, serializeRef(ref, now))
    saved.push(REF_PARAM)
  }
  return saved
}

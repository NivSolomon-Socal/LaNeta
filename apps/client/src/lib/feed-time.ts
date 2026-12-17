/**
 * The odds feed sends UTC times without a zone suffix ("2026-12-16 02:00:00" or
 * "2026-12-16T02:00:00"). `new Date()` would read those as local time, so treat a
 * missing zone as UTC.
 */
export function parseFeedTime(value: unknown): Date {
  // Never throw: a missing or non-string time gives an Invalid Date, like `new Date()` did
  if (typeof value !== 'string') return new Date(NaN)
  const s = value.trim()
  // Zone as Z, a numeric offset, or a name such as "UTC" / "GMT"
  const hasZone = /(?:Z|[+-]\d{2}(?::?\d{2})?|\s*[A-Z]{2,5})$/i.test(s.replace(/^\d{4}-\d{2}-\d{2}/, ''))
  if (hasZone || !/^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(s)
  const iso = s.replace(' ', 'T')
  const utc = new Date(/T/.test(iso) ? `${iso}Z` : `${iso}T00:00:00Z`)
  return Number.isNaN(utc.getTime()) ? new Date(s) : utc
}

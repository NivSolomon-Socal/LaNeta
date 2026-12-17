/**
 * The odds feed sends UTC times without a zone suffix ("2026-12-16 02:00:00" or
 * "2026-12-16T02:00:00"). `new Date()` would read those as local time, so treat a
 * missing zone as UTC.
 */
export function parseFeedTime(value: string): Date {
  const s = value.trim()
  const hasZone = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(s.replace(/^\d{4}-\d{2}-\d{2}/, ''))
  if (hasZone || !/^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(s)
  const iso = s.replace(' ', 'T')
  return new Date(/T/.test(iso) ? `${iso}Z` : `${iso}T00:00:00Z`)
}

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

export interface WatchlistItem {
  id: string
  eventId: string
  eventName: string
  sportCode: string
  selectionName: string
  initialOdds: number
  targetOdds: number | null
  startTime: string
  createdAt: string
  /** Newest price the odds check saw (upcoming items only); null before its first check. */
  currentOdds?: number | null
  /** When that price was read. */
  snapshotAt?: string | null
}

export interface WatchlistResponse {
  items: WatchlistItem[]
  finished: WatchlistItem[]
  /** Most upcoming selections a user can watch. */
  limit: number
  /** Move, in decimal odds, that sends an alert. */
  alertThreshold: number
}

// Used until the API answers (and if an older API leaves the fields out).
export const DEFAULT_WATCHLIST_LIMIT = 10
export const DEFAULT_ALERT_THRESHOLD = 0.15

export type WatchlistResult = { ok: true } | { ok: false; error?: string }

const itemPath = (eventId: string, selectionName: string) =>
  `${API_URL}/api/watchlist/${encodeURIComponent(eventId)}/${encodeURIComponent(selectionName)}`

async function readJson(res: Response): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  try {
    return await res.json()
  } catch {
    return { success: false }
  }
}

export async function fetchWatchlist(token: string): Promise<WatchlistResponse | null> {
  const res = await fetch(`${API_URL}/api/watchlist`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const data = await readJson(res)
  if (!data.success) return null
  return {
    items: (data.items as WatchlistItem[]) || [],
    finished: (data.finished as WatchlistItem[]) || [],
    limit: typeof data.limit === 'number' ? data.limit : DEFAULT_WATCHLIST_LIMIT,
    alertThreshold: typeof data.alertThreshold === 'number' ? data.alertThreshold : DEFAULT_ALERT_THRESHOLD,
  }
}

export async function addToWatchlist(
  token: string,
  params: {
    eventId: string
    eventName: string
    sportCode: string
    selectionName: string
    currentOdds: number
    targetOdds?: number | null
    startTime: string
  }
): Promise<{ item: WatchlistItem | null; error?: string }> {
  const res = await fetch(`${API_URL}/api/watchlist`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  })
  const data = await readJson(res)
  return data.success ? { item: data.item as WatchlistItem } : { item: null, error: data.error }
}

export async function removeFromWatchlist(
  token: string,
  eventId: string,
  selectionName: string
): Promise<WatchlistResult> {
  const res = await fetch(itemPath(eventId, selectionName), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  })
  const data = await readJson(res)
  return data.success ? { ok: true } : { ok: false, error: data.error }
}

export async function updateTargetOdds(
  token: string,
  eventId: string,
  selectionName: string,
  targetOdds: number | null
): Promise<WatchlistResult> {
  const res = await fetch(itemPath(eventId, selectionName), {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ targetOdds }),
  })
  const data = await readJson(res)
  return data.success ? { ok: true } : { ok: false, error: data.error }
}

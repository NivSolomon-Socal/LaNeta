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
}

export interface WatchlistResponse {
  items: WatchlistItem[]
  finished: WatchlistItem[]
}

export async function fetchWatchlist(token: string): Promise<WatchlistResponse> {
  const res = await fetch(`${API_URL}/api/watchlist`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const data = await res.json()
  return data.success ? { items: data.items || [], finished: data.finished || [] } : { items: [], finished: [] }
}

export async function addToWatchlist(
  token: string,
  params: {
    eventId: string
    eventName: string
    sportCode: string
    selectionName: string
    currentOdds: number
    targetOdds?: number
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
  const data = await res.json()
  return data.success ? { item: data.item } : { item: null, error: data.error }
}

export async function removeFromWatchlist(
  token: string,
  eventId: string,
  selectionName: string
): Promise<boolean> {
  const res = await fetch(
    `${API_URL}/api/watchlist/${eventId}/${encodeURIComponent(selectionName)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }
  )
  const data = await res.json()
  return data.success
}

export async function updateTargetOdds(
  token: string,
  eventId: string,
  selectionName: string,
  targetOdds: number | null
): Promise<boolean> {
  const res = await fetch(
    `${API_URL}/api/watchlist/${eventId}/${encodeURIComponent(selectionName)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ targetOdds }),
    }
  )
  const data = await res.json()
  return data.success
}

import { toEventPageData, type NeutralEventMarkets } from '@/lib/sports-format'

export type EventMarketsResult =
  | { status: 'ok'; data: ReturnType<typeof toEventPageData> }
  | { status: 'not_found' }
  | { status: 'error' }

/**
 * Fetches an event's markets. `not_found` for a 404, a 400 (malformed event id) or a 200 without
 * the event;
 * network failures, timeouts and other HTTP errors are `error` (temporary).
 */
export async function loadEventMarkets(
  url: string,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  init?: RequestInit
): Promise<EventMarketsResult> {
  try {
    const res = await fetchImpl(url, init)
    // 400: the API rejected the event id itself (malformed), so retrying can't help
    if (res.status === 404 || res.status === 400) return { status: 'not_found' }
    if (!res.ok) return { status: 'error' }
    const json = await res.json()
    const event: NeutralEventMarkets | undefined = json?.success ? json.data?.event : undefined
    if (!event) return { status: 'not_found' }
    return { status: 'ok', data: toEventPageData(event) }
  } catch (error: any) {
    console.error('[SSR] Error fetching event markets:', error?.message)
    return { status: 'error' }
  }
}

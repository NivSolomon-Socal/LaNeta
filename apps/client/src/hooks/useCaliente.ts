'use client'

import { useState, useEffect, useCallback } from 'react'
import type { Event, SportType } from '@/types'
import {
  fetchEventsForSport,
  fetchEventsWithOdds,
  fetchTopEvents,
  fetchMarketsForEvent,
  fetchOddsForEvent,
  fetchAllMarketsForEvent,
  LANETA_TO_CALIENTE,
} from '@/services/caliente'
import type { CalienteMarket } from '@/types/caliente'

interface UseCalienteEventsResult {
  events: Event[]
  loading: boolean
  error: string | null
  refetch: () => Promise<void>
}

interface UseCalienteMarketsResult {
  markets: CalienteMarket[]
  loading: boolean
  error: string | null
  refetch: () => Promise<void>
}

/**
 * Hook to fetch events for a specific sport from Caliente API
 */
export function useCalienteEvents(sport: SportType | null, includeOdds: boolean = true): UseCalienteEventsResult {
  const [events, setEvents] = useState<Event[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    if (!sport) {
      setEvents([])
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)

    try {
      const data = includeOdds
        ? await fetchEventsWithOdds(sport)
        : await fetchEventsForSport(sport)
      setEvents(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch events')
      setEvents([])
    } finally {
      setLoading(false)
    }
  }, [sport, includeOdds])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  return { events, loading, error, refetch: fetchData }
}

/**
 * Hook to fetch top/featured events from Caliente API
 */
export function useTopEvents(days: number = 7): UseCalienteEventsResult {
  const [events, setEvents] = useState<Event[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const data = await fetchTopEvents(days)
      setEvents(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch top events')
      setEvents([])
    } finally {
      setLoading(false)
    }
  }, [days])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  return { events, loading, error, refetch: fetchData }
}

/**
 * Hook to fetch markets/odds for a specific event
 */
export function useEventMarkets(eventId: string | null): UseCalienteMarketsResult {
  const [markets, setMarkets] = useState<CalienteMarket[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    if (!eventId) {
      setMarkets([])
      return
    }

    setLoading(true)
    setError(null)

    try {
      const data = await fetchMarketsForEvent(eventId)
      setMarkets(data || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch markets')
      setMarkets([])
    } finally {
      setLoading(false)
    }
  }, [eventId])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  return { markets, loading, error, refetch: fetchData }
}

/**
 * Hook to fetch odds for a specific event with market sort
 */
export function useEventOdds(
  eventId: string | null,
  mktSort: string = 'MRES'
): UseCalienteMarketsResult {
  const [markets, setMarkets] = useState<CalienteMarket[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    if (!eventId) {
      setMarkets([])
      return
    }

    setLoading(true)
    setError(null)

    try {
      const data = await fetchOddsForEvent(eventId, mktSort)
      setMarkets(data || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch odds')
      setMarkets([])
    } finally {
      setLoading(false)
    }
  }, [eventId, mktSort])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  return { markets, loading, error, refetch: fetchData }
}

/**
 * Hook to fetch events for multiple sports
 */
export function useMultipleSportsEvents(
  sports: SportType[]
): UseCalienteEventsResult {
  const [events, setEvents] = useState<Event[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const results = await Promise.allSettled(
        sports.map((sport) => fetchEventsForSport(sport))
      )
      const allEvents = results
        .filter((r): r is PromiseFulfilledResult<Event[]> => r.status === 'fulfilled')
        .flatMap((r) => r.value)
      setEvents(allEvents)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch events')
      setEvents([])
    } finally {
      setLoading(false)
    }
  }, [sports])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  return { events, loading, error, refetch: fetchData }
}

/**
 * Hook to fetch events with odds for ALL sports
 */
export function useAllSportsEventsWithOdds(): UseCalienteEventsResult {
  const [events, setEvents] = useState<Event[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const allSports: SportType[] = ['futbol', 'basketball', 'tennis', 'americano', 'box', 'baseball']
      const results = await Promise.allSettled(
        allSports.map((sport) => fetchEventsWithOdds(sport))
      )
      const allEvents = results
        .filter((r): r is PromiseFulfilledResult<Event[]> => r.status === 'fulfilled')
        .flatMap((r) => r.value)
      setEvents(allEvents)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch events')
      setEvents([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchData()

    // Auto-refresh every 60 seconds for live data
    const interval = setInterval(fetchData, 60000)
    return () => clearInterval(interval)
  }, [fetchData])

  return { events, loading, error, refetch: fetchData }
}

/**
 * Fetch ALL markets for an event (used by event detail page).
 * Supports server-side search filtering.
 */
export function useAllEventMarkets(eventId: string | null, search?: string) {
  type MarketsResult = Awaited<ReturnType<typeof fetchAllMarketsForEvent>>
  const [data, setData] = useState<MarketsResult>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    if (!eventId) return
    setLoading(true)
    setError(null)
    try {
      const result = await fetchAllMarketsForEvent(eventId, search)
      setData(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch markets')
    } finally {
      setLoading(false)
    }
  }, [eventId, search])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  return { data, loading, error, refetch: fetchData }
}

/**
 * Get the Caliente sport code for a laneta sport type
 */
export function getCalienteSportCode(sport: SportType): string | undefined {
  return LANETA_TO_CALIENTE[sport]
}

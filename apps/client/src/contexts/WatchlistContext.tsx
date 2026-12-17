'use client'

import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { useSocket } from '@/contexts/SocketContext'
import {
  fetchWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  updateTargetOdds,
  DEFAULT_ALERT_THRESHOLD,
  DEFAULT_WATCHLIST_LIMIT,
  type WatchlistItem,
} from '@/services/watchlist'
import { selectionLabel, watchlistErrorMessage } from '@/lib/watchlist'
import { toast } from 'sonner'

interface AddWatchParams {
  eventId: string
  eventName: string
  sportCode: string
  selectionName: string
  currentOdds: number
  targetOdds?: number | null
  startTime: string
}

interface WatchlistContextType {
  items: WatchlistItem[]
  finished: WatchlistItem[]
  loading: boolean
  /** False until the first fetch for the signed-in user has finished (so an empty list isn't shown too early). */
  loaded: boolean
  /** Most upcoming selections a user can watch. */
  limit: number
  /** Move, in decimal odds, that sends an alert. */
  alertThreshold: number
  isWatching: (eventId: string, selectionName: string) => boolean
  addWatch: (params: AddWatchParams) => Promise<void>
  removeWatch: (eventId: string, selectionName: string) => Promise<void>
  /** Sets (or clears, with null) the target odds. Resolves true when saved. */
  setTarget: (eventId: string, selectionName: string, targetOdds: number | null) => Promise<boolean>
  refetch: () => Promise<void>
}

const WatchlistContext = createContext<WatchlistContextType>({
  items: [],
  finished: [],
  loading: false,
  loaded: false,
  limit: DEFAULT_WATCHLIST_LIMIT,
  alertThreshold: DEFAULT_ALERT_THRESHOLD,
  isWatching: () => false,
  addWatch: async () => {},
  removeWatch: async () => {},
  setTarget: async () => false,
  refetch: async () => {},
})

const sameSelection = (eventId: string, selectionName: string) => (item: WatchlistItem) =>
  item.eventId === eventId && item.selectionName === selectionName

/** Keeps the list sorted by kickoff, as the API returns it. */
const byStartTime = (a: WatchlistItem, b: WatchlistItem) =>
  new Date(a.startTime).getTime() - new Date(b.startTime).getTime()

export function WatchlistProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<WatchlistItem[]>([])
  const [finished, setFinished] = useState<WatchlistItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [limit, setLimit] = useState(DEFAULT_WATCHLIST_LIMIT)
  const [alertThreshold, setAlertThreshold] = useState(DEFAULT_ALERT_THRESHOLD)
  const { isSignedIn, getToken } = useAuth()
  const { user } = useUser()
  const router = useRouter()
  const { socket } = useSocket()
  // The latest list and limit, for callbacks that must read them without re-creating themselves.
  const itemsRef = useRef(items)
  itemsRef.current = items
  const limitRef = useRef(limit)
  limitRef.current = limit
  // Counts local changes (add, remove, target). A fetch that started before one of them
  // answers with an older list, so its items are dropped instead of undoing the change.
  const changesRef = useRef(0)
  const startChange = () => {
    changesRef.current += 1
  }

  const fetchItems = useCallback(async () => {
    if (!isSignedIn) {
      setItems([])
      setFinished([])
      setLoaded(false)
      return
    }
    const changesAtStart = changesRef.current
    try {
      setLoading(true)
      const token = await getToken()
      if (token) {
        const data = await fetchWatchlist(token)
        // A failed fetch keeps what is on screen rather than emptying the list.
        if (data) {
          if (changesRef.current === changesAtStart) setItems(data.items)
          setFinished(data.finished)
          setLimit(data.limit)
          setAlertThreshold(data.alertThreshold)
        }
      }
    } catch {
      // silent fail: watchlist is non-critical
    } finally {
      setLoading(false)
      setLoaded(true)
    }
  }, [isSignedIn, getToken])

  // Once per signed-in user. Keyed on the id, not the user object or `fetchItems`: both
  // get new identities after loading (profile refresh, new token getter), which fetched again.
  const fetchRef = useRef(fetchItems)
  fetchRef.current = fetchItems
  const userKey = user?.clerkId ?? null
  useEffect(() => {
    if (userKey) void fetchRef.current()
  }, [userKey])

  // An odds alert means the job read new prices: refresh, once for a burst of alerts.
  useEffect(() => {
    if (!socket) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onNotification = (data: { type?: string }) => {
      if (data?.type !== 'odds_movement') return
      clearTimeout(timer)
      timer = setTimeout(() => void fetchRef.current(), 1500)
    }
    socket.on('notification', onNotification)
    return () => {
      clearTimeout(timer)
      socket.off('notification', onNotification)
    }
  }, [socket])

  const isWatching = useCallback(
    (eventId: string, selectionName: string) => items.some(sameSelection(eventId, selectionName)),
    [items]
  )

  // Shown right away; replaced by the saved row, or taken out again if the save fails.
  const addWatch = useCallback(
    async (params: AddWatchParams) => {
      const matches = sameSelection(params.eventId, params.selectionName)
      // The server would refuse a new selection past the limit: say so without the
      // row appearing and disappearing.
      const watched = itemsRef.current
      if (!watched.some(matches) && watched.length >= limitRef.current) {
        toast.error(watchlistErrorMessage(`Watchlist limit reached (max ${limitRef.current})`))
        return
      }
      const token = await getToken()
      if (!token) return
      startChange()
      const placeholder: WatchlistItem = {
        id: `pending:${params.eventId}:${params.selectionName}`,
        eventId: params.eventId,
        eventName: params.eventName,
        sportCode: params.sportCode,
        selectionName: params.selectionName,
        initialOdds: params.currentOdds,
        targetOdds: params.targetOdds ?? null,
        startTime: params.startTime,
        createdAt: new Date().toISOString(),
        currentOdds: params.currentOdds,
        snapshotAt: null,
      }
      setItems(prev => [...prev.filter(i => !matches(i)), placeholder].sort(byStartTime))

      let result: Awaited<ReturnType<typeof addToWatchlist>>
      try {
        result = await addToWatchlist(token, params)
      } catch {
        result = { item: null }
      }
      if (result.item) {
        const saved: WatchlistItem = { ...result.item, currentOdds: params.currentOdds, snapshotAt: null }
        setItems(prev => prev.map(i => (i.id === placeholder.id ? saved : i)))
        toast.success(`Siguiendo: ${selectionLabel(params.selectionName)}`, {
          description: 'Te avisaremos cuando la cuota se mueva.',
          action: { label: 'Poner objetivo', onClick: () => router.push('/watchlist') },
        })
      } else {
        setItems(prev => prev.filter(i => i.id !== placeholder.id))
        toast.error(watchlistErrorMessage(result.error, 'No se pudo seguir esta cuota. Inténtalo de nuevo.'))
      }
    },
    [getToken, router]
  )

  // Taken out right away; put back if the delete fails. The toast offers to undo.
  const removeWatch = useCallback(
    async (eventId: string, selectionName: string) => {
      const token = await getToken()
      if (!token) return
      const matches = sameSelection(eventId, selectionName)
      const removed = itemsRef.current.find(matches)
      startChange()
      setItems(prev => prev.filter(i => !matches(i)))

      let result: Awaited<ReturnType<typeof removeFromWatchlist>>
      try {
        result = await removeFromWatchlist(token, eventId, selectionName)
      } catch {
        result = { ok: false }
      }
      if (!result.ok) {
        if (removed) setItems(prev => (prev.some(matches) ? prev : [...prev, removed].sort(byStartTime)))
        toast.error(watchlistErrorMessage(result.error, 'No se pudo eliminar. Inténtalo de nuevo.'))
        return
      }
      toast.success(`Dejaste de seguir: ${selectionLabel(selectionName)}`, {
        ...(removed && {
          action: {
            label: 'Deshacer',
            // Re-adds it as it was: same starting odds and target.
            onClick: () => {
              void addWatch({
                eventId: removed.eventId,
                eventName: removed.eventName,
                sportCode: removed.sportCode,
                selectionName: removed.selectionName,
                currentOdds: removed.initialOdds,
                targetOdds: removed.targetOdds,
                startTime: removed.startTime,
              })
            },
          },
        }),
      })
    },
    [getToken, addWatch]
  )

  const setTarget = useCallback(
    async (eventId: string, selectionName: string, targetOdds: number | null) => {
      const token = await getToken()
      if (!token) return false
      const matches = sameSelection(eventId, selectionName)
      const previous = itemsRef.current.find(matches)?.targetOdds ?? null
      startChange()
      const apply = (value: number | null) =>
        setItems(prev => prev.map(i => (matches(i) ? { ...i, targetOdds: value } : i)))
      apply(targetOdds)

      let result: Awaited<ReturnType<typeof updateTargetOdds>>
      try {
        result = await updateTargetOdds(token, eventId, selectionName, targetOdds)
      } catch {
        result = { ok: false }
      }
      if (!result.ok) {
        apply(previous)
        toast.error(watchlistErrorMessage(result.error, 'No se pudo guardar el objetivo. Inténtalo de nuevo.'))
        return false
      }
      toast.success(
        targetOdds === null ? 'Objetivo eliminado' : `Te avisaremos cuando llegue a ${targetOdds.toFixed(2)}`
      )
      return true
    },
    [getToken]
  )

  return (
    <WatchlistContext.Provider
      value={{
        items,
        finished,
        loading,
        loaded,
        limit,
        alertThreshold,
        isWatching,
        addWatch,
        removeWatch,
        setTarget,
        refetch: fetchItems,
      }}
    >
      {children}
    </WatchlistContext.Provider>
  )
}

export function useWatchlist() {
  return useContext(WatchlistContext)
}

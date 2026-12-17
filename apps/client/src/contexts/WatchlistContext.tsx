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
import { selectionLabel, upcomingCount, watchlistErrorMessage } from '@/lib/watchlist'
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
  /**
   * False until a fetch for the signed-in user has succeeded. A failed first fetch leaves it
   * false (with `failed` true): an empty list there doesn't mean nothing is followed.
   */
  loaded: boolean
  /** The last fetch failed (no token, error answer or network). Cleared by the next success. */
  failed: boolean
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
  failed: false,
  limit: DEFAULT_WATCHLIST_LIMIT,
  alertThreshold: DEFAULT_ALERT_THRESHOLD,
  isWatching: () => false,
  addWatch: async () => {},
  removeWatch: async () => {},
  setTarget: async () => false,
  refetch: async () => {},
})

/** Automatic retries of a failed first load; after these, only on return to the tab. */
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000]
const RETRY_ON_RETURN_GAP_MS = 10_000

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
  const [failed, setFailed] = useState(false)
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
  // Bumped when a different user signs in: an answer or change for the previous user is dropped.
  const userGenRef = useRef(0)
  // Bumped by every fetch: only the newest one's answer is used, so an older answer that
  // arrives late can't overwrite it (or flag a failure the newer fetch already got past).
  const fetchSeqRef = useRef(0)
  // Automatic retries of a first load that failed, for the backoff.
  const retriesRef = useRef(0)
  // When the last fetch started, so focus/online retries don't fire on every event.
  const lastFetchAtRef = useRef(0)

  // Drops the list, and any answer or change still in flight, when the user signs out or
  // another one signs in.
  const resetForNewUser = () => {
    userGenRef.current += 1
    fetchSeqRef.current += 1
    changesRef.current += 1
    retriesRef.current = 0
    setItems([])
    setFinished([])
    setLoading(false)
    setLoaded(false)
    setFailed(false)
    setLimit(DEFAULT_WATCHLIST_LIMIT)
    setAlertThreshold(DEFAULT_ALERT_THRESHOLD)
  }

  const fetchItems = useCallback(async () => {
    if (!isSignedIn) {
      fetchSeqRef.current += 1 // a fetch still in flight must not fill the list
      setItems([])
      setFinished([])
      setLoading(false)
      setLoaded(false)
      setFailed(false)
      return
    }
    const changesAtStart = changesRef.current
    const seq = ++fetchSeqRef.current
    lastFetchAtRef.current = Date.now()
    let data: Awaited<ReturnType<typeof fetchWatchlist>> = null
    setLoading(true)
    try {
      const token = await getToken()
      if (token) data = await fetchWatchlist(token)
    } catch {
      data = null
    }
    // A newer fetch started meanwhile (or another user signed in): its answer wins.
    if (fetchSeqRef.current !== seq) return
    setLoading(false)
    // A failed fetch keeps what is on screen rather than emptying the list, and doesn't
    // mark it loaded: before a first success, followed selections would look unfollowed.
    if (!data) {
      setFailed(true)
      return
    }
    if (changesRef.current === changesAtStart) setItems(data.items)
    setFinished(data.finished)
    setLimit(data.limit)
    setAlertThreshold(data.alertThreshold)
    setFailed(false)
    setLoaded(true)
  }, [isSignedIn, getToken])

  // Once per signed-in user. Keyed on the id, not the user object or `fetchItems`: both
  // get new identities after loading (profile refresh, new token getter), which fetched again.
  const fetchRef = useRef(fetchItems)
  fetchRef.current = fetchItems
  const userKey = user?.clerkId ?? null
  // The last signed-in user whose list this is. The user object can go null and come back
  // for the same person (a failed profile refresh), which must not wipe their list.
  const listOwnerRef = useRef<string | null>(null)
  useEffect(() => {
    if (!userKey) return
    if (listOwnerRef.current !== null && listOwnerRef.current !== userKey) resetForNewUser()
    listOwnerRef.current = userKey
    void fetchRef.current()
  }, [userKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Signed out in Clerk (not just a profile refresh that failed): forget the list.
  useEffect(() => {
    if (isSignedIn !== false || listOwnerRef.current === null) return
    listOwnerRef.current = null
    resetForNewUser()
  }, [isSignedIn]) // eslint-disable-line react-hooks/exhaustive-deps

  // The list never loaded, so follow buttons stay disabled: try again a few times, backing
  // off (not while the tab is hidden), then only when the user comes back to the tab or the
  // connection returns. The "Reintentar" button on /watchlist works at any time.
  const needsRetry = Boolean(userKey) && failed && !loaded && !loading
  useEffect(() => {
    if (loaded) retriesRef.current = 0
  }, [loaded])
  useEffect(() => {
    if (!needsRetry) return
    const retryNow = () => void fetchRef.current()
    let timer: ReturnType<typeof setTimeout> | undefined
    const delay = RETRY_DELAYS_MS[retriesRef.current]
    if (delay !== undefined && !document.hidden) {
      timer = setTimeout(() => {
        retriesRef.current += 1
        retryNow()
      }, delay)
    }
    // At most one fetch per RETRY_ON_RETURN_GAP_MS for these events.
    const onReturn = () => {
      if (document.hidden || Date.now() - lastFetchAtRef.current < RETRY_ON_RETURN_GAP_MS) return
      retryNow()
    }
    window.addEventListener('online', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [needsRetry])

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
      // row appearing and disappearing. Counted like the server: events not started yet.
      const watched = itemsRef.current
      if (!watched.some(matches) && upcomingCount(watched) >= limitRef.current) {
        toast.error(watchlistErrorMessage(`Watchlist limit reached (max ${limitRef.current})`))
        return
      }
      const userGen = userGenRef.current
      const token = await getToken()
      if (!token || userGenRef.current !== userGen) return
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
      if (userGenRef.current !== userGen) return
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
      const userGen = userGenRef.current
      const token = await getToken()
      if (!token || userGenRef.current !== userGen) return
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
      // Another user signed in meanwhile: don't put this row back into their list.
      if (userGenRef.current !== userGen) return
      if (!result.ok) {
        if (removed) setItems(prev => (prev.some(matches) ? prev : [...prev, removed].sort(byStartTime)))
        toast.error(watchlistErrorMessage(result.error, 'No se pudo eliminar. Inténtalo de nuevo.'))
        return
      }
      toast.success(`Dejaste de seguir: ${selectionLabel(selectionName)}`, {
        ...(removed && {
          action: {
            label: 'Deshacer',
            // Re-adds it as it was: same starting odds and target. Not after another user
            // signed in: it would land in their list.
            onClick: () => {
              if (userGenRef.current !== userGen) return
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
      const userGen = userGenRef.current
      const token = await getToken()
      if (!token || userGenRef.current !== userGen) return false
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
      if (userGenRef.current !== userGen) return false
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
        failed,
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

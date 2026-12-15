'use client'

import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import {
  fetchWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  type WatchlistItem,
} from '@/services/watchlist'
import { toast } from 'sonner'

interface WatchlistContextType {
  items: WatchlistItem[]
  finished: WatchlistItem[]
  loading: boolean
  isWatching: (eventId: string, selectionName: string) => boolean
  addWatch: (params: {
    eventId: string
    eventName: string
    sportCode: string
    selectionName: string
    currentOdds: number
    targetOdds?: number
    startTime: string
  }) => Promise<void>
  removeWatch: (eventId: string, selectionName: string) => Promise<void>
  refetch: () => Promise<void>
}

const WatchlistContext = createContext<WatchlistContextType>({
  items: [],
  finished: [],
  loading: false,
  isWatching: () => false,
  addWatch: async () => {},
  removeWatch: async () => {},
  refetch: async () => {},
})

export function WatchlistProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<WatchlistItem[]>([])
  const [finished, setFinished] = useState<WatchlistItem[]>([])
  const [loading, setLoading] = useState(false)
  const { isSignedIn, getToken } = useAuth()
  const { user } = useUser()

  const fetchItems = useCallback(async () => {
    if (!isSignedIn) {
      setItems([])
      setFinished([])
      return
    }
    try {
      setLoading(true)
      const token = await getToken()
      if (token) {
        const data = await fetchWatchlist(token)
        setItems(data.items)
        setFinished(data.finished)
      }
    } catch {
      // silent fail — watchlist is non-critical
    } finally {
      setLoading(false)
    }
  }, [isSignedIn, getToken])

  useEffect(() => {
    if (user) fetchItems()
  }, [user, fetchItems])

  const isWatching = useCallback(
    (eventId: string, selectionName: string) => {
      return items.some(
        item => item.eventId === eventId && item.selectionName === selectionName
      )
    },
    [items]
  )

  const addWatch = useCallback(
    async (params: Parameters<WatchlistContextType['addWatch']>[0]) => {
      const token = await getToken()
      if (!token) return
      const { item, error } = await addToWatchlist(token, params)
      if (item) {
        setItems(prev => [item, ...prev])
        toast.success(`Siguiendo: ${params.selectionName}`)
      } else {
        toast.error(error || 'No se pudo agregar a la lista')
      }
    },
    [getToken]
  )

  const removeWatch = useCallback(
    async (eventId: string, selectionName: string) => {
      const token = await getToken()
      if (!token) return
      const success = await removeFromWatchlist(token, eventId, selectionName)
      if (success) {
        setItems(prev =>
          prev.filter(
            item => !(item.eventId === eventId && item.selectionName === selectionName)
          )
        )
        toast.success('Eliminado de la lista')
      }
    },
    [getToken]
  )

  return (
    <WatchlistContext.Provider
      value={{ items, finished, loading, isWatching, addWatch, removeWatch, refetch: fetchItems }}
    >
      {children}
    </WatchlistContext.Provider>
  )
}

export function useWatchlist() {
  return useContext(WatchlistContext)
}

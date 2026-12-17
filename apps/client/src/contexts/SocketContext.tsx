'use client'

import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react'
import { io, Socket } from 'socket.io-client'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { buildSocketAuth, retryRefusedConnections } from '@/lib/socket-auth'
import { loadUserNotifications, removeLegacyNotifications, saveUserNotifications } from '@/lib/notification-storage'

export interface Notification {
  id: string
  title: string
  message: string
  type: 'info' | 'success' | 'warning' | 'error' | 'odds_movement'
  read: boolean
  timestamp: number
  data?: Record<string, any>
}

interface SocketContextType {
  socket: Socket | null
  isConnected: boolean
  notifications: Notification[]
  unreadCount: number
  markAsRead: (id: string) => void
  markAllAsRead: () => void
  clearNotifications: () => void
}

const SocketContext = createContext<SocketContextType>({
  socket: null,
  isConnected: false,
  notifications: [],
  unreadCount: 0,
  markAsRead: () => {},
  markAllAsRead: () => {},
  clearNotifications: () => {},
})

// Socket.io is served by apps/worker. In production the load balancer routes /socket.io on
// the API domain to it, so the API URL is enough; locally the worker has its own port (4100).
const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'
const MAX_NOTIFICATIONS = 50
const EMPTY: Notification[] = []

export function SocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  // Notifications are kept per user. `owner` records whose list `items` is, so a stale list
  // is never shown to (or saved under) a different user.
  const [store, setStore] = useState<{ owner: string | null; items: Notification[] }>({ owner: null, items: [] })
  const { isSignedIn, getToken } = useAuth()
  const { user } = useUser()
  const userId = isSignedIn ? user?.clerkId ?? null : null
  const notifications = store.owner === userId && userId ? store.items : EMPTY
  const getTokenRef = useRef(getToken)
  getTokenRef.current = getToken

  const setNotifications = useCallback((update: (prev: Notification[]) => Notification[]) => {
    setStore(prev => ({ ...prev, items: update(prev.items) }))
  }, [])

  // Load the signed-in user's notifications; clear them on sign-out or user change
  useEffect(() => {
    removeLegacyNotifications(localStorage)
    setStore({ owner: userId, items: userId ? loadUserNotifications<Notification>(localStorage, userId) : [] })
  }, [userId])

  // Persist under the owner's key only
  useEffect(() => {
    if (store.owner && store.owner === userId) {
      saveUserNotifications(localStorage, store.owner, store.items, MAX_NOTIFICATIONS)
    }
  }, [store, userId])

  useEffect(() => {
    if (!isSignedIn || !user?.clerkId) return

    let s: Socket | null = null
    let stopRetry: (() => void) | null = null
    let cancelled = false

    const connect = async () => {
      if (cancelled) return

      s = io(SOCKET_URL, {
        path: '/socket.io',
        transports: ['polling', 'websocket'],
        auth: buildSocketAuth(() => getTokenRef.current(), user.clerkId),
      })

      stopRetry = retryRefusedConnections(s)
      s.on('connect', () => setIsConnected(true))
      s.on('disconnect', () => setIsConnected(false))

      s.on('notification', (data: { title: string; message: string; type?: string; data?: Record<string, any> }) => {
        const notif: Notification = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: data.title,
          message: data.message,
          type: (data.type as Notification['type']) || 'info',
          read: false,
          timestamp: Date.now(),
          data: data.data,
        }
        setNotifications(prev => [notif, ...prev].slice(0, MAX_NOTIFICATIONS))
      })

      setSocket(s)
    }

    connect()

    return () => {
      cancelled = true
      stopRetry?.()
      s?.disconnect()
      setSocket(null)
      setIsConnected(false)
    }
  }, [isSignedIn, user?.clerkId])

  const markAsRead = useCallback((id: string) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n))
  }, [])

  const markAllAsRead = useCallback(() => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })))
  }, [])

  const clearNotifications = useCallback(() => {
    setNotifications(() => [])
  }, [])

  const unreadCount = notifications.filter(n => !n.read).length

  return (
    <SocketContext.Provider value={{ socket, isConnected, notifications, unreadCount, markAsRead, markAllAsRead, clearNotifications }}>
      {children}
    </SocketContext.Provider>
  )
}

export function useSocket() {
  return useContext(SocketContext)
}

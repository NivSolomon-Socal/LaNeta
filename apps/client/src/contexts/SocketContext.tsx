'use client'

import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react'
import { io, Socket } from 'socket.io-client'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'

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
const STORAGE_KEY = 'laneta_notifications'
const MAX_NOTIFICATIONS = 50

function loadNotifications(): Notification[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveNotifications(notifications: Notification[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notifications.slice(0, MAX_NOTIFICATIONS)))
  } catch {}
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const { isSignedIn, getToken } = useAuth()
  const { user } = useUser()
  const getTokenRef = useRef(getToken)
  getTokenRef.current = getToken

  // Load from localStorage on mount
  useEffect(() => {
    setNotifications(loadNotifications())
  }, [])

  // Persist whenever notifications change
  useEffect(() => {
    if (notifications.length > 0 || localStorage.getItem(STORAGE_KEY)) {
      saveNotifications(notifications)
    }
  }, [notifications])

  useEffect(() => {
    if (!isSignedIn || !user?.clerkId) return

    let s: Socket | null = null
    let cancelled = false

    const connect = async () => {
      const token = await getTokenRef.current()
      if (!token || cancelled) return

      s = io(SOCKET_URL, {
        path: '/socket.io',
        transports: ['polling', 'websocket'],
        auth: { token, clerkId: user.clerkId },
      })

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
    setNotifications([])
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

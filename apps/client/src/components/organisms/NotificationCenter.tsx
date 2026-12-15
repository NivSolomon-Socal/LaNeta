'use client'

import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Bell, Check, CheckCheck, Trash2, Info, AlertTriangle, AlertCircle, CheckCircle, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSocket, type Notification } from '@/contexts/SocketContext'

const typeConfig: Record<Notification['type'], { icon: typeof Info; color: string }> = {
  info: { icon: Info, color: 'text-blue-400' },
  success: { icon: CheckCircle, color: 'text-green-400' },
  warning: { icon: AlertTriangle, color: 'text-yellow-400' },
  error: { icon: AlertCircle, color: 'text-red-400' },
  odds_movement: { icon: TrendingUp, color: 'text-orange-400' },
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'Ahora'
  if (mins < 60) return `Hace ${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `Hace ${hours}h`
  const days = Math.floor(hours / 24)
  return `Hace ${days}d`
}

export function NotificationCenter() {
  const { notifications, unreadCount, markAsRead, markAllAsRead, clearNotifications } = useSocket()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const router = useRouter()

  const handleNotificationClick = (notif: Notification) => {
    markAsRead(notif.id)
    if (notif.type === 'odds_movement' && notif.data?.eventId) {
      router.push(`/event/${notif.data.eventId}`)
      setOpen(false)
    }
  }

  // Close on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    if (open) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div ref={ref} className="relative">
      {/* Bell button */}
      <button
        onClick={() => setOpen(!open)}
        className={cn(
          'relative rounded-xl flex items-center justify-center w-8 h-8',
          'bg-bg-tertiary hover:bg-bg-elevated',
          'border border-border hover:border-border-hover',
          'transition-all duration-200',
        )}
        aria-label="Notificaciones"
      >
        <Bell className="w-4 h-4 text-text-secondary" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold leading-none">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown */}
      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 max-h-[70vh] rounded-xl bg-bg-secondary border border-border shadow-2xl z-[100] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <h3 className="text-sm font-semibold text-text-primary">Notificaciones</h3>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  onClick={markAllAsRead}
                  className="p-1.5 rounded-lg hover:bg-bg-tertiary transition-colors"
                  title="Marcar todo como leido"
                >
                  <CheckCheck className="w-4 h-4 text-text-tertiary" />
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  onClick={() => { clearNotifications(); setOpen(false) }}
                  className="p-1.5 rounded-lg hover:bg-bg-tertiary transition-colors"
                  title="Borrar todo"
                >
                  <Trash2 className="w-4 h-4 text-text-tertiary" />
                </button>
              )}
            </div>
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-text-tertiary">
                <Bell className="w-8 h-8 mb-2 opacity-40" />
                <p className="text-sm">Sin notificaciones</p>
              </div>
            ) : (
              notifications.map(notif => {
                const { icon: Icon, color } = typeConfig[notif.type]
                return (
                  <button
                    key={notif.id}
                    onClick={() => handleNotificationClick(notif)}
                    className={cn(
                      'w-full flex items-start gap-3 px-4 py-3 text-left transition-colors border-b border-border/50 last:border-0',
                      notif.read
                        ? 'bg-transparent hover:bg-bg-tertiary/50'
                        : 'bg-accent/5 hover:bg-accent/10'
                    )}
                  >
                    <div className={cn('mt-0.5 shrink-0', color)}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className={cn('text-sm truncate', notif.read ? 'text-text-secondary' : 'text-text-primary font-medium')}>
                          {notif.title}
                        </p>
                        {!notif.read && (
                          <span className="shrink-0 w-2 h-2 rounded-full bg-accent" />
                        )}
                      </div>
                      <p className="text-xs text-text-tertiary mt-0.5 line-clamp-2">{notif.message}</p>
                      <p className="text-[10px] text-text-tertiary mt-1">{timeAgo(notif.timestamp)}</p>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

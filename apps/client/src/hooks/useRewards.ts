'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { useSocket } from '@/contexts/SocketContext'
import { useRewardsAvailability } from '@/contexts/RewardsAvailabilityContext'
import { FALLBACK_PROGRESS, FALLBACK_TASKS } from '@/lib/rewards-fallback'

// ── Types ──

export interface RewardTask {
  id: string
  type: string
  name: string
  description: string
  points: number
  maxPerUser: number | null
  cooldownHours: number | null
  completedCount: number
  isMaxed: boolean
  isActive: boolean
}

export interface Station {
  id: string
  name: string
  description: string
  pointsRequired: number
  prizeName: string
  prizeDetails: Record<string, any> | null
  sortOrder: number
  unlocked: boolean
  status: 'locked' | 'available' | 'claimed' | 'fulfilled'
  unlockedAt: string | null
  claimedAt: string | null
  fulfilledAt: string | null
}

export interface NextStation {
  id: string
  name: string
  pointsRequired: number
  pointsRemaining: number
  prizeName: string
}

export interface ReferralStats {
  code: string
  signupCount: number
  pointsEarned: number
}

export interface RewardsProgress {
  totalPoints: number
  stations: Station[]
  nextStation: NextStation | null
}

// ── Hook ──

export function useRewards() {
  const { getToken } = useAuth()
  const { user } = useUser()
  const { socket } = useSocket()
  const { available, status } = useRewardsAvailability()

  const [progress, setProgress] = useState<RewardsProgress | null>(null)
  const [tasks, setTasks] = useState<RewardTask[]>([])
  const [referral, setReferral] = useState<ReferralStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const hasLoadedRef = useRef(false)
  const userId = user?.id ?? null
  const userIdRef = useRef(userId)

  // A different account signed in: drop the previous user's data and show the loader again
  useEffect(() => {
    if (userIdRef.current === userId) return
    userIdRef.current = userId
    hasLoadedRef.current = false
    setProgress(null)
    setTasks([])
    setReferral(null)
    setError(null)
    setLoading(true)
  }, [userId])

  const fetchWithAuth = useCallback(async (url: string, options?: RequestInit) => {
    const token = await getToken()
    if (!token) throw new Error('Not authenticated')
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...options?.headers,
      },
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Request failed')
    return data
  }, [getToken])

  // Fetch all reward data
  const fetchRewards = useCallback(async () => {
    if (!user) return
    // Rewards API missing: no calls; laneta-server's default route and missions for a
    // user with 0 points, so the page looks like the old deploy (write actions disabled).
    if (!available) {
      if (status === 'unavailable') {
        setProgress(FALLBACK_PROGRESS)
        setTasks(FALLBACK_TASKS)
        setReferral(null)
        setLoading(false)
      }
      return
    }
    // Loading state only on the first load; focus/refresh refetches keep the page in place
    if (!hasLoadedRef.current) setLoading(true)
    setError(null)
    const requestUserId = user.id
    const isSameUser = () => userIdRef.current === requestUserId
    try {
      const [progressRes, tasksRes, referralRes] = await Promise.all([
        fetchWithAuth('/api/rewards/progress'),
        fetchWithAuth('/api/rewards/tasks'),
        fetchWithAuth('/api/rewards/referral'),
      ])
      // Ignore a response that finished after the account changed
      if (!isSameUser()) return
      setProgress(progressRes.data)
      setTasks(tasksRes.data)
      setReferral(referralRes.data)
      hasLoadedRef.current = true
    } catch (err: any) {
      if (!isSameUser()) return
      setError(err.message || 'Failed to load rewards')
    } finally {
      if (isSameUser()) setLoading(false)
    }
  }, [user, fetchWithAuth, available, status])

  // Initial fetch + refetch when page regains focus (e.g. navigating back from comments)
  useEffect(() => {
    fetchRewards()
    const onFocus = () => fetchRewards()
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchRewards()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [fetchRewards])

  // Listen for refresh events from other components (e.g. FeedbackModal)
  useEffect(() => {
    const handler = () => fetchRewards()
    window.addEventListener('rewards:refresh', handler)
    return () => window.removeEventListener('rewards:refresh', handler)
  }, [fetchRewards])

  // Listen for real-time point updates
  useEffect(() => {
    if (!socket) return

    const handlePointsEarned = (data: any) => {
      setProgress((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          totalPoints: data.totalPoints,
          stations: prev.stations.map((s) => {
            const newlyUnlocked = data.newStationsUnlocked?.find((ns: any) => ns.id === s.id)
            if (newlyUnlocked) {
              return { ...s, unlocked: true, status: 'available' as const, unlockedAt: new Date().toISOString() }
            }
            return s
          }),
          nextStation: prev.nextStation && data.totalPoints >= prev.nextStation.pointsRequired
            ? prev.stations.find((s) => s.pointsRequired > data.totalPoints)
              ? {
                  id: prev.stations.find((s) => s.pointsRequired > data.totalPoints)!.id,
                  name: prev.stations.find((s) => s.pointsRequired > data.totalPoints)!.name,
                  pointsRequired: prev.stations.find((s) => s.pointsRequired > data.totalPoints)!.pointsRequired,
                  pointsRemaining: prev.stations.find((s) => s.pointsRequired > data.totalPoints)!.pointsRequired - data.totalPoints,
                  prizeName: prev.stations.find((s) => s.pointsRequired > data.totalPoints)!.prizeName,
                }
              : null
            : prev.nextStation
              ? { ...prev.nextStation, pointsRemaining: prev.nextStation.pointsRequired - data.totalPoints }
              : null,
        }
      })

      // Update task completion count
      if (data.taskType) {
        setTasks((prev) =>
          prev.map((t) =>
            t.type === data.taskType ? { ...t, completedCount: t.completedCount + 1 } : t
          )
        )
      }
    }

    socket.on('rewards:points_earned', handlePointsEarned)
    return () => { socket.off('rewards:points_earned', handlePointsEarned) }
  }, [socket])

  // ── Actions ──

  // Refetch after a short delay to pick up server-side point changes
  const refetchAfterAction = useCallback(() => {
    setTimeout(() => fetchRewards(), 500)
  }, [fetchRewards])

  const claimStation = useCallback(async (stationId: string) => {
    const data = await fetchWithAuth(`/api/rewards/stations/${stationId}/claim`, { method: 'POST' })
    setProgress((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        stations: prev.stations.map((s) =>
          s.id === stationId ? { ...s, status: 'claimed' as const, claimedAt: new Date().toISOString() } : s
        ),
      }
    })
    refetchAfterAction()
    return data
  }, [fetchWithAuth, refetchAfterAction])

  const submitFeedback = useCallback(async (text: string) => {
    const data = await fetchWithAuth('/api/rewards/feedback', {
      method: 'POST',
      body: JSON.stringify({ text }),
    })
    refetchAfterAction()
    return data
  }, [fetchWithAuth, refetchAfterAction])

  const claimSocialFollow = useCallback(async (platform: string, username: string) => {
    const data = await fetchWithAuth('/api/rewards/social-follow', {
      method: 'POST',
      body: JSON.stringify({ platform, username }),
    })
    refetchAfterAction()
    return data
  }, [fetchWithAuth, refetchAfterAction])

  const claimTelegramJoin = useCallback(async (username?: string) => {
    const data = await fetchWithAuth('/api/rewards/telegram-join', {
      method: 'POST',
      body: JSON.stringify({ username }),
    })
    refetchAfterAction()
    return data
  }, [fetchWithAuth, refetchAfterAction])

  return {
    progress,
    tasks,
    referral,
    loading,
    error,
    refetch: fetchRewards,
    claimStation,
    submitFeedback,
    claimSocialFollow,
    claimTelegramJoin,
  }
}

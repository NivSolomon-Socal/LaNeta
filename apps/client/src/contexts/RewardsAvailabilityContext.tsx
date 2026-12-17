'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { REF_STORAGE_KEY, isRefRejected, readStoredRef, refAppliesToAccount } from '@/lib/capture-params'
import { REWARDS_UNAVAILABLE_TEXT, isTemporaryFailure, REWARDS_RETRY_MS, rewardsStatusFromResponse, type RewardsStatus } from '@/lib/rewards-availability'

interface RewardsAvailability {
  status: RewardsStatus
  /** True only once the rewards API answered: every rewards call and control waits for it. */
  available: boolean
  /** Tooltip / aria text for disabled rewards controls. */
  unavailableText: string
}

const RewardsAvailabilityContext = createContext<RewardsAvailability>({
  status: 'checking',
  available: false,
  unavailableText: REWARDS_UNAVAILABLE_TEXT,
})

/**
 * One GET /api/rewards/progress, shared by every rewards feature (header
 * points, banner, menus, /rewards, feedback, referral). While it answers with an error,
 * those features stay visible but disabled, and make no calls of their own. It turns
 * itself back on once the rewards API exists: no setting to change.
 */
export function RewardsAvailabilityProvider({ children }: { children: ReactNode }) {
  const { user } = useUser()
  const { getToken } = useAuth()
  const [status, setStatus] = useState<RewardsStatus>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!user || status !== 'checking') return
    // An "unavailable" answer is remembered for a few minutes, so reloads don't call the
    // missing API again; it is checked again after that, so it turns on soon after the API exists.
    if (isRecentlyUnavailable()) {
      setStatus('unavailable')
      return
    }
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    ;(async () => {
      let httpStatus: number | undefined
      try {
        const token = await getToken()
        if (!token) return
        const res = await fetch('/api/rewards/progress', { headers: { Authorization: `Bearer ${token}` } })
        httpStatus = res.status
      } catch {
        httpStatus = undefined
      }
      const next = rewardsStatusFromResponse(httpStatus)
      if (next === 'unavailable') rememberUnavailable()
      if (!cancelled && next) setStatus(next)
      // A temporary failure (rate limit, server or network error) is not "unavailable": probe again.
      if (!cancelled && !next && isTemporaryFailure(httpStatus)) {
        retryTimer = setTimeout(() => setAttempt((n) => n + 1), REWARDS_RETRY_MS)
      }
    })()
    return () => {
      cancelled = true
      clearTimeout(retryTimer)
    }
  }, [user, getToken, status, attempt])

  // A referral code captured from any landing page (localStorage 'ref', kept 30 days), applied once rewards works,
  // and only to an account created after the code was captured (a new user the link brought in).
  // Kept until the API accepts or rejects it, so it's applied later if the API isn't there yet.
  useEffect(() => {
    if (!user || status !== 'available') return
    const stored = readStoredRef(localStorage)
    if (!stored) return
    const applies = refAppliesToAccount(stored.savedAt, user.createdAt)
    if (applies === false) {
      localStorage.removeItem(REF_STORAGE_KEY)
      return
    }
    if (applies === null) return
    const { code } = stored
    ;(async () => {
      try {
        const token = await getToken()
        if (!token) return
        const res = await fetch('/api/rewards/apply-referral', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ code }),
        })
        const data = await res.json().catch(() => ({}))
        if ((res.ok && data.success) || isRefRejected(res.status)) localStorage.removeItem(REF_STORAGE_KEY)
      } catch {
        // Kept for the next session.
      }
    })()
  }, [user, status, getToken])

  return (
    <RewardsAvailabilityContext.Provider
      value={{ status, available: status === 'available', unavailableText: REWARDS_UNAVAILABLE_TEXT }}
    >
      {children}
    </RewardsAvailabilityContext.Provider>
  )
}

export const useRewardsAvailability = () => useContext(RewardsAvailabilityContext)

const UNAVAILABLE_KEY = 'laneta_rewards_unavailable_at'
const UNAVAILABLE_TTL_MS = 5 * 60 * 1000

function isRecentlyUnavailable(): boolean {
  try {
    const at = Number(sessionStorage.getItem(UNAVAILABLE_KEY))
    return Number.isFinite(at) && at > 0 && Date.now() - at < UNAVAILABLE_TTL_MS
  } catch {
    return false
  }
}

function rememberUnavailable() {
  try {
    sessionStorage.setItem(UNAVAILABLE_KEY, String(Date.now()))
  } catch {
    // Storage blocked: the check simply runs on each page load.
  }
}

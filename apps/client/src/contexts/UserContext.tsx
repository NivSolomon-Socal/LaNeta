'use client'

import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useRouter, usePathname } from 'next/navigation'
import posthog from 'posthog-js'

export interface User {
  id: string
  clerkId: string
  email: string
  firstName: string
  lastName: string
  imageUrl: string
  timeZone: string | null
  language: 'spanish' | 'english'
  amountToBet: number
  timeToSpendMinutes: number
  alerts: boolean
  existingAccounts: string[]
  emailPreferences: {
    sportsAlerts: boolean
    weeklyDigest: boolean
    promotions: boolean
  }
  subscription: {
    name: string
    type: string
  } | null
  onboardingCompleted: boolean
  clickId: string | null
  network: string | null
  createdAt: string
  referredBy: string | null
}

interface UserContextType {
  user: User | null
  loading: boolean
  error: string | null
  isBanned: boolean
  refetch: () => Promise<void>
}

const UserContext = createContext<UserContextType | undefined>(undefined)

interface UserProviderProps {
  children: ReactNode
}

// Pages accessible to users who haven't completed onboarding
const ONBOARDING_ALLOWED_PATHS = ['/sign-in', '/sign-up', '/onboarding']

export function UserProvider({ children }: UserProviderProps) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isBanned, setIsBanned] = useState(false)
  const [isRedirecting, setIsRedirecting] = useState(false)
  const { isSignedIn, isLoaded, getToken } = useAuth()
  const router = useRouter()
  const pathname = usePathname()

  const fetchUser = useCallback(async () => {

    if (!isSignedIn) {
      if (typeof window !== 'undefined' && posthog.__loaded) {
        posthog.reset()
      }
      setUser(null)
      setLoading(false)
      return
    }

    try {
      setLoading(true)
      setError(null)

      const token = await getToken()
      const response = await fetch('/api/user/me', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = await response.json()

      if (response.status === 403 && data.error === 'Your account has been suspended') {
        setIsBanned(true)
        setUser(null)
        setLoading(false)
        return
      }

      if (data.success && data.user) {
        setUser(data.user)

        if (typeof window !== 'undefined' && posthog.__loaded) {
          posthog.identify(data.user.id, {
            email: data.user.email,
            firstName: data.user.firstName,
            lastName: data.user.lastName,
            clerkId: data.user.clerkId,
            onboardingCompleted: data.user.onboardingCompleted,
            subscription: data.user.subscription?.name ?? 'free',
            language: data.user.language,
            timeZone: data.user.timeZone,
          })
        }

        // Send tracking params from localStorage if not already saved
        if (!data.user.clickId && !data.user.network) {
          const var1 = localStorage.getItem('var1')
          const var2 = localStorage.getItem('var2')
          const area = localStorage.getItem('area') // referral code
          if (var1 || var2 || area) {
            fetch('/api/user/tracking', {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                network: var1 || undefined,
                clickId: var2 || undefined,
                area: area || undefined,
              }),
            }).catch(() => {})
          }
        }

        // Apply referral code from localStorage if present (one-time, after signup)
        const refCode = localStorage.getItem('ref')
        console.log('[Referral] Check localStorage ref:', refCode || '(none)')
        if (refCode) {
          try {
            const refRes = await fetch('/api/rewards/apply-referral', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({ code: refCode }),
            })
            const refData = await refRes.json()
            if (refRes.ok && refData.success) {
              // Only remove from localStorage after successful processing
              localStorage.removeItem('ref')
              console.log('[Referral] Applied successfully:', refCode)
            } else {
              // Keep in localStorage to retry on next load
              console.warn('[Referral] Failed to apply, will retry:', refData.error)
            }
          } catch (err) {
            // Keep in localStorage to retry on next load
            console.warn('[Referral] Network error, will retry:', err)
          }
        }

        // Redirect to home if onboarding not completed and trying to access protected routes
        const isOnboardingAllowedPath = ONBOARDING_ALLOWED_PATHS.some(path =>
          pathname === path || pathname?.startsWith('/sign-in') || pathname?.startsWith('/sign-up')
        )

        if (!data.user.onboardingCompleted && !isOnboardingAllowedPath) {
          setIsRedirecting(true)
          router.push('/onboarding')
          return
        }
      } else {
        setError(data.error || 'Failed to fetch user')
        setUser(null)
      }
    } catch (err) {
      setError('Failed to fetch user')
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [isSignedIn, pathname, router, getToken])

  useEffect(() => {
    if (isLoaded) {
      fetchUser()
    }
  }, [isLoaded, isSignedIn, fetchUser])

  // Reset redirecting state when pathname changes
  useEffect(() => {
    setIsRedirecting(false)
  }, [pathname])

  const refetch = useCallback(async () => {
    await fetchUser()
  }, [fetchUser])

  // Block rendering while checking onboarding status for protected routes
  const isOnboardingAllowedPath = ONBOARDING_ALLOWED_PATHS.some(path =>
    pathname === path || pathname?.startsWith('/sign-in') || pathname?.startsWith('/sign-up')
  )

  // Show nothing while redirecting to prevent flash of protected content
  if (isRedirecting) {
    return null
  }

  // Show suspended screen
  if (isBanned) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="text-center max-w-md space-y-4">
          <div className="text-6xl">🚫</div>
          <h1 className="text-2xl font-bold text-foreground">Cuenta suspendida</h1>
          <p className="text-muted-foreground">
            Tu cuenta ha sido suspendida por violar nuestras normas de comunidad.
            Si crees que esto es un error, contacta a soporte <a href="mailto:notifications@laneta.ai">notifications@laneta.ai</a>.
          </p>
        </div>
      </div>
    )
  }

  // For protected routes, block rendering until we confirm onboarding is complete
  if (isSignedIn && !isOnboardingAllowedPath && (loading || (user && !user.onboardingCompleted))) {
    return null
  }

  return (
    <UserContext.Provider value={{ user, loading, error, isBanned, refetch }}>
      {children}
    </UserContext.Provider>
  )
}

export function useUser() {
  const context = useContext(UserContext)
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider')
  }
  return context
}

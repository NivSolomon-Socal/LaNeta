'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import { captureTracking, pickTrackingParams } from '@/lib/tracking-params'

/**
 * Captures the affiliate params (var1/var2/area) again on sign-in/sign-up pages, where
 * Clerk can race with the global QueryParamCapture. Same first-click rule as everywhere
 * (src/lib/tracking-params.ts): a stored partner and a stored area are never replaced,
 * so a second partner's link can't overwrite the first one's area.
 */
export function CaptureRefCode() {
  const searchParams = useSearchParams()

  useEffect(() => {
    captureTracking(pickTrackingParams(searchParams))
  }, [searchParams])

  return null
}

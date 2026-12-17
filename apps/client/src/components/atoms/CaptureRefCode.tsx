'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import { captureRef, landingParams } from '@/lib/capture-params'
import { captureTracking, pickTrackingParams } from '@/lib/tracking-params'

/**
 * Captures the referral code `ref` and the affiliate params (var1/var2/area) again on
 * sign-in/sign-up pages (the root QueryParamCapture does it on every page), where Clerk can race
 * with the global QueryParamCapture and drop the values. Reads them from `redirect_url` too: a
 * signed-out visit to `/dashboard?ref=ABC` arrives here as `?redirect_url=…%3Fref%3DABC`.
 * Affiliate params follow the first-click rule (src/lib/tracking-params.ts): a stored partner and
 * a stored area are never replaced.
 */
export function CaptureRefCode() {
  const searchParams = useSearchParams()

  useEffect(() => {
    const params = landingParams(searchParams.toString(), window.location.origin)
    captureTracking(pickTrackingParams(params))
    captureRef(params, localStorage)
  }, [searchParams])

  return null
}

'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import { captureParams, landingParams } from '@/lib/capture-params'

/**
 * Also captures ref, var1, var2 and area on sign-in/sign-up pages (the root QueryParamCapture
 * does it on every page), where Clerk can race with the global QueryParamCapture and drop the
 * values before they hit localStorage. Reads them from `redirect_url` too: a signed-out visit to
 * `/dashboard?ref=ABC` arrives here as `?redirect_url=…%3Fref%3DABC`.
 */
export function CaptureRefCode() {
  const searchParams = useSearchParams()

  useEffect(() => {
    captureParams(landingParams(searchParams.toString(), window.location.origin), localStorage)
  }, [searchParams])

  return null
}

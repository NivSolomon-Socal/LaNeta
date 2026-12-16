'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import { captureParams } from '@/lib/capture-params'

/**
 * Also captures ?ref= and ?area= on sign-in/sign-up pages (the root QueryParamCapture
 * does it on every page), where
 * Clerk can race with the global QueryParamCapture and drop the values
 * before they hit localStorage.
 */
export function CaptureRefCode() {
  const searchParams = useSearchParams()

  useEffect(() => {
    captureParams(searchParams, localStorage)
  }, [searchParams])

  return null
}

'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useQueryParams } from '@/hooks/useQueryParams'
import { trackCta } from '@/lib/track'

interface CtaLinkProps {
  href: string
  ctaId: string
  placement: string
  className?: string
  children: React.ReactNode
}

/**
 * Link to an in-app page that carries the stored var1/var2/area params and reports the click.
 * It renders the plain href first, so server and client HTML match, then adds the params.
 */
export function CtaLink({ href, ctaId, placement, className, children }: CtaLinkProps) {
  const { appendQueryParams } = useQueryParams()
  const [finalHref, setFinalHref] = useState(href)

  useEffect(() => {
    setFinalHref(appendQueryParams(href))
  }, [appendQueryParams, href])

  return (
    <Link href={finalHref} className={className} onClick={() => trackCta(ctaId, placement)}>
      {children}
    </Link>
  )
}

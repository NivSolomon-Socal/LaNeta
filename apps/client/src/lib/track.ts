import posthog from 'posthog-js'

export function trackCta(ctaId: string, placement: string) {
  if (typeof window === 'undefined' || !posthog.__loaded) return
  posthog.capture('cta_clicked', { cta_id: ctaId, placement })
}

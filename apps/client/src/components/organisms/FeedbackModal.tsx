'use client'

import { useState, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { useRewardsAvailability } from '@/contexts/RewardsAvailabilityContext'
import { cn } from '@/lib/utils'
import { MessageSquare, X, Loader2, Gift, Heart } from 'lucide-react'

const RATINGS = [
  { value: 1, emoji: '😞', label: 'Mala' },
  { value: 2, emoji: '😐', label: 'Regular' },
  { value: 3, emoji: '🙂', label: 'Buena' },
  { value: 4, emoji: '😊', label: 'Muy buena' },
  { value: 5, emoji: '🤩', label: 'Excelente' },
]

interface FeedbackModalProps {
  open: boolean
  onClose: () => void
}

export function FeedbackModal({ open, onClose }: FeedbackModalProps) {
  const { available: rewardsAvailable, unavailableText: rewardsUnavailableText } = useRewardsAvailability()
  const { getToken } = useAuth()
  const { user } = useUser()

  const [rating, setRating] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ submitted: boolean; pointsAwarded: boolean; points: number } | null>(null)

  // Reset state when modal opens
  useEffect(() => {
    if (open) {
      setRating(null)
      setText('')
      setResult(null)
      setError(null)
    }
  }, [open])

  // Lock body scroll
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden'
    }
    return () => { document.body.style.overflow = '' }
  }, [open])

  const handleSubmit = async () => {
    if (!rewardsAvailable) return
    if (!rating) return
    if (text.trim().length < 10) return

    const fullText = `[Rating: ${rating}/5] ${text.trim()}`
    try {
      setSubmitting(true)
      setError(null)
      const token = await getToken()
      const res = await fetch('/api/rewards/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: fullText, rating }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.data) throw new Error(data.error)

      setResult({
        submitted: true,
        pointsAwarded: data.data.pointsAwarded,
        points: data.data.points,
      })
      if (data.data.pointsAwarded) {
        window.dispatchEvent(new CustomEvent('rewards:refresh'))
      }
    } catch {
      // Keep the form and the text so the user can retry.
      setError('No pudimos enviar tu feedback. Intenta de nuevo.')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />

      {/* Modal */}
      <div className="relative bg-bg-secondary rounded-t-3xl sm:rounded-2xl border border-border w-full max-w-md max-h-[90vh] overflow-y-auto">
        {result?.submitted ? (
          /* ── Thank you state ── */
          <div className="p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-accent-primary/20 to-accent-premium/20 border border-accent-primary/25 flex items-center justify-center mx-auto mb-5">
              <Heart className="w-8 h-8 text-accent-primary" />
            </div>
            <h3 className="text-xl font-bold text-text-primary mb-2">Gracias por tu feedback!</h3>
            <p className="text-sm text-text-secondary mb-4">Tu opinion nos ayuda a mejorar Laneta.</p>

            {result.pointsAwarded ? (
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-accent-primary/10 border border-accent-primary/20 mb-6">
                <Gift className="w-4 h-4 text-accent-primary" />
                <span className="text-sm font-bold text-accent-primary">+{result.points} puntos ganados</span>
              </div>
            ) : (
              <p className="text-xs text-text-muted mb-6">Ya recibiste puntos por tu primer feedback.</p>
            )}

            <button
              onClick={onClose}
              className="w-full py-3 rounded-xl bg-bg-tertiary text-text-primary font-semibold text-sm hover:bg-bg-elevated transition-colors"
            >
              Cerrar
            </button>
          </div>
        ) : (
          /* ── Form state ── */
          <div className="p-6">
            {/* Header */}
            <div className="flex items-start justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-accent-primary/20 to-accent-premium/20 border border-accent-primary/25 flex items-center justify-center">
                  <MessageSquare className="w-5 h-5 text-accent-primary" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-text-primary">Tu opinion</h3>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <Gift className="w-3 h-3 text-accent-primary" />
                    {/* <span className="text-[11px] font-bold text-accent-primary">+200 pts por tu primer feedback</span> */}
                  </div>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 -mr-2 -mt-1 rounded-xl text-text-muted hover:bg-bg-tertiary hover:text-text-primary transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Rating */}
            <div className="mb-5">
              <label className="text-sm font-semibold text-text-primary mb-3 block">
                Como calificarias Laneta?
              </label>
              <div className="flex gap-2">
                {RATINGS.map((r) => (
                  <button
                    key={r.value}
                    onClick={() => setRating(r.value)}
                    className={cn(
                      'flex-1 flex flex-col items-center gap-1 py-3 rounded-xl border transition-all duration-200',
                      rating === r.value
                        ? 'bg-accent-primary/15 border-accent-primary scale-105'
                        : 'bg-bg-primary border-border hover:border-border-hover'
                    )}
                  >
                    <span className="text-2xl">{r.emoji}</span>
                    <span className={cn(
                      'text-[10px] font-semibold',
                      rating === r.value ? 'text-accent-primary' : 'text-text-muted'
                    )}>
                      {r.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Text — required */}
            <div className="mb-5">
              <label className="text-sm font-semibold text-text-primary mb-2 block">
                Cuentanos mas <span className="text-accent-danger">*</span>
              </label>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Que te gusta? Que podemos mejorar? Que funciones te gustaria ver?"
                rows={4}
                className="w-full rounded-xl bg-bg-primary border border-border p-3 text-sm text-text-primary placeholder:text-text-muted resize-none focus:outline-none focus:ring-2 focus:ring-accent-primary/50 transition-shadow"
                autoFocus
              />
              <div className="flex items-center justify-between mt-1">
                <p className={cn(
                  'text-[10px]',
                  text.trim().length > 0 && text.trim().length < 10 ? 'text-accent-danger' : 'text-text-muted'
                )}>
                  {text.trim().length > 0 && text.trim().length < 10
                    ? `Minimo 10 caracteres (${text.trim().length}/10)`
                    : `${text.length}/2000`}
                </p>
              </div>
            </div>

            {/* Submit */}
            {!rewardsAvailable && (
              <p role="status" className="text-xs text-text-muted text-center mb-2">
                <span>{rewardsUnavailableText}: el feedback se podrá enviar pronto.</span>
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-accent-danger text-center mb-2">{error}</p>
            )}
            <button
              onClick={handleSubmit}
              disabled={!rewardsAvailable || submitting || !rating || text.trim().length < 10}
              aria-disabled={!rewardsAvailable || submitting || !rating || text.trim().length < 10}
              title={rewardsAvailable ? undefined : rewardsUnavailableText}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-accent-primary to-accent-premium text-white font-bold text-sm shadow-lg shadow-accent-primary/20 hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98]"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : (error ? 'Reintentar' : 'Enviar feedback')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Floating feedback widget ──

export function FeedbackWidget() {
  const [open, setOpen] = useState(false)
  const { user } = useUser()
  const pathname = usePathname()

  // Listen for global "open-feedback" event (from sidebar, rewards page, etc.)
  useEffect(() => {
    const handler = () => setOpen(true)
    window.addEventListener('open-feedback', handler)
    return () => window.removeEventListener('open-feedback', handler)
  }, [])

  if (!user) return null
  // Hide on public share landings — those pages are the pitch
  if (pathname?.startsWith('/comment') || pathname?.startsWith('/onboarding')) return null

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={cn(
          'fixed z-40 bottom-20 right-4 md:bottom-6 md:right-6',
          'w-12 h-12 rounded-full',
          'bg-gradient-to-br from-accent-primary to-accent-premium text-white shadow-lg shadow-accent-primary/30',
          'hover:brightness-110 hover:shadow-accent-primary/40 hover:scale-105',
          'active:scale-95 transition-all duration-200',
          'flex items-center justify-center'
        )}
        aria-label="Enviar feedback"
      >
        <MessageSquare className="w-5 h-5" />
      </button>
      <FeedbackModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

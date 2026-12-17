'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { reportComment } from '@/services/comments/api'
import { useAuth } from '@clerk/nextjs'

const REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Acoso' },
  { value: 'hate_speech', label: 'Discurso de odio' },
  { value: 'misinformation', label: 'Desinformación' },
  { value: 'other', label: 'Otro' },
] as const

interface ReportModalProps {
  commentId: string
  onClose: () => void
  onSuccess?: () => void
}

export function ReportModal({ commentId, onClose, onSuccess }: ReportModalProps) {
  const { getToken } = useAuth()
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async () => {
    if (!reason) return
    setSubmitting(true)
    setError('')
    try {
      const token = await getToken()
      if (!token) throw new Error('Not authenticated')
      await reportComment(commentId, reason, details || undefined, token)
      onSuccess?.()
      onClose()
    } catch (err: any) {
      setError(err.message || 'Error al enviar reporte')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 dark:bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="bg-bg-primary border border-border rounded-2xl p-5 w-full max-w-sm mx-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-text-primary">Reportar comentario</h3>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary transition">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2.5 mb-4">
          {REASONS.map((r) => (
            <label
              key={r.value}
              className="flex items-center gap-3 cursor-pointer p-2 rounded-lg hover:bg-bg-secondary transition"
            >
              <input
                type="radio"
                name="reason"
                value={r.value}
                checked={reason === r.value}
                onChange={() => setReason(r.value)}
                className="accent-green-500"
              />
              <span className="text-sm text-text-secondary">{r.label}</span>
            </label>
          ))}
        </div>

        {reason === 'other' && (
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Describe el problema..."
            maxLength={300}
            rows={3}
            className="w-full bg-bg-tertiary border border-border rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-muted resize-none mb-4 focus:outline-none focus:ring-1 focus:ring-green-600"
          />
        )}

        {error && <p className="text-red-400 text-xs mb-3">{error}</p>}

        <div className="flex gap-3 justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-text-tertiary hover:text-text-primary transition"
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={!reason || submitting}
            className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-500 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            {submitting ? 'Enviando...' : 'Reportar'}
          </button>
        </div>
      </div>
    </div>
  )
}

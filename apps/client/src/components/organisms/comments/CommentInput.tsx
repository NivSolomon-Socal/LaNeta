'use client'

import { useState, useRef } from 'react'
import { Send } from 'lucide-react'

interface CommentInputProps {
  onSubmit: (content: string) => Promise<void>
  placeholder?: string
  userImageUrl?: string
  compact?: boolean
}

const MAX_CHARS = 500

export function CommentInput({
  onSubmit,
  placeholder = 'Escribe un comentario...',
  userImageUrl,
  compact = false,
}: CommentInputProps) {
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const charCount = content.length
  const isOverLimit = charCount > MAX_CHARS
  const isEmpty = content.trim().length === 0
  const isDisabled = isEmpty || isOverLimit || submitting

  const handleSubmit = async () => {
    if (isDisabled) return
    setSubmitting(true)
    try {
      await onSubmit(content.trim())
      setContent('')
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto'
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  return (
    <div className={`flex gap-3 ${compact ? '' : 'rounded-xl bg-bg-secondary border border-border p-3'}`}>
      {!compact && userImageUrl && (
        <img
          src={userImageUrl}
          alt=""
          className="h-8 w-8 rounded-full object-cover flex-shrink-0 mt-1"
        />
      )}
      <div className="flex-1">
        <textarea
          ref={textareaRef}
          value={content}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={compact ? 1 : 2}
          className="w-full bg-bg-tertiary rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-muted resize-none focus:outline-none focus:ring-1 focus:ring-green-600 border border-border"
        />
        <div className="flex items-center justify-between mt-1.5">
          <span
            className={`text-xs ${
              isOverLimit
                ? 'text-red-500'
                : charCount > 450
                ? 'text-yellow-500'
                : 'text-text-muted'
            }`}
          >
            {charCount > 0 && `${charCount}/${MAX_CHARS}`}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-text-muted hidden sm:inline">⌘+Enter</span>
            <button
              onClick={handleSubmit}
              disabled={isDisabled}
              className="flex items-center gap-1.5 rounded-full bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-500 disabled:opacity-30 disabled:cursor-not-allowed transition-all active:scale-95"
            >
              <Send className="h-3 w-3" />
              Publicar
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

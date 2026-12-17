'use client'

import { useState } from 'react'
import { Heart, MessageCircle, Share2, Flag, Trash2 } from 'lucide-react'
import type { Comment } from '@/services/comments/api'
import { CommentInput } from './CommentInput'
import { ReportModal } from './ReportModal'
import { previewCursor, repliesCursor } from './comment-state'

interface CommentItemProps {
  comment: Comment
  currentUserId?: string
  isReply?: boolean
  onReply: (parentId: string, content: string) => Promise<void>
  onLoadReplies?: (parentId: string, cursor?: string) => Promise<string | null>
  onLike: (commentId: string) => Promise<void>
  onDelete: (commentId: string, parentId?: string | null) => Promise<void>
}

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000)
  if (seconds < 60) return 'ahora'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  const months = Math.floor(days / 30)
  return `${months}mes${months > 1 ? 'es' : ''}`
}

export function CommentItem({
  comment,
  currentUserId,
  isReply = false,
  onReply,
  onLoadReplies,
  onLike,
  onDelete,
}: CommentItemProps) {
  const [showReplyInput, setShowReplyInput] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)
  const [loadedCursor, setLoadedCursor] = useState<string | null>(null)
  // Kept from the first render, when the replies are still the server's preview.
  const [preview] = useState(() => previewCursor(comment.replies))
  const [loadingReplies, setLoadingReplies] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reported, setReported] = useState(false)
  const [copied, setCopied] = useState(false)

  const isOwner = currentUserId === comment.userId

  // All replies live in the parent's list (initial fetch, "load more", new ones),
  // so likes and deletes on them reach the screen, and all of them are shown.
  const visibleReplies = comment.replies || []
  const hiddenRepliesCount = Math.max(0, comment.repliesCount - visibleReplies.length)

  const handleLoadMoreReplies = async () => {
    setLoadingReplies(true)
    try {
      const last = await onLoadReplies?.(comment.id, repliesCursor(preview, loadedCursor))
      if (last) setLoadedCursor(last)
    } catch {
      // silently fail
    } finally {
      setLoadingReplies(false)
    }
  }

  const handleReply = async (content: string) => {
    await onReply(comment.id, content)
    setShowReplyInput(false)
  }

  const handleShare = () => {
    const url = `${window.location.origin}/comment/${comment.id}`
    navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true)
      setTimeout(() => setConfirmDelete(false), 3000)
      return
    }
    await onDelete(comment.id, comment.parentId)
    setConfirmDelete(false)
  }

  return (
    <div className={isReply ? 'ml-6 xs:ml-8 border-l-2 border-border pl-3 xs:pl-4' : ''}>
      <div className="rounded-xl bg-bg-secondary hover:bg-bg-tertiary transition-colors p-3 xs:p-4">
        {/* Header */}
        <div className="flex items-center gap-2.5 mb-2">
          <img
            src={comment.user.imageUrl || '/default-avatar.png'}
            alt={comment.user.firstName}
            className="h-7 w-7 rounded-full object-cover"
          />
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-text-primary text-xs truncate">
              {comment.user.firstName} {comment.user.lastName?.[0]}.
            </span>
            <span className="text-[10px] text-text-muted flex-shrink-0">
              {timeAgo(comment.createdAt)}
            </span>
          </div>
        </div>

        {/* Content */}
        <p className="text-text-secondary text-sm leading-relaxed whitespace-pre-wrap break-words mb-3">
          {comment.content}
        </p>

        {/* Actions */}
        <div className="flex items-center gap-3 xs:gap-4 text-[11px] text-text-muted">
          {/* Like */}
          <button
            onClick={() => onLike(comment.id)}
            className={`flex items-center gap-1 transition active:scale-90 ${
              comment.isLiked ? 'text-red-500' : 'hover:text-red-400'
            }`}
          >
            <Heart
              className="h-3.5 w-3.5"
              fill={comment.isLiked ? 'currentColor' : 'none'}
            />
            {comment.likesCount > 0 && <span>{comment.likesCount}</span>}
          </button>

          {/* Reply (only top-level) */}
          {!isReply && (
            <button
              onClick={() => setShowReplyInput(!showReplyInput)}
              className="flex items-center gap-1 hover:text-blue-400 transition"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              {comment.repliesCount > 0 && <span>{comment.repliesCount}</span>}
            </button>
          )}

          {/* Share */}
          <button
            onClick={handleShare}
            className={`flex items-center gap-1 transition ${copied ? 'text-green-400' : 'hover:text-green-400'}`}
          >
            <Share2 className="h-3.5 w-3.5" />
            {copied && <span>Copiado</span>}
          </button>

          {/* Report */}
          {!isOwner && currentUserId && !reported && (
            <button
              onClick={() => setShowReportModal(true)}
              className="flex items-center gap-1 hover:text-yellow-400 transition"
            >
              <Flag className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Delete (own comment) */}
          {isOwner && (
            <button
              onClick={handleDelete}
              className={`flex items-center gap-1 transition ${
                confirmDelete ? 'text-red-500' : 'hover:text-red-400'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmDelete && <span>¿Confirmar?</span>}
            </button>
          )}
        </div>
      </div>

      {/* Reply input */}
      {showReplyInput && (
        <div className="ml-6 xs:ml-8 mt-2">
          <CommentInput
            onSubmit={handleReply}
            placeholder={`Responder a ${comment.user.firstName}...`}
            compact
          />
        </div>
      )}

      {/* Replies */}
      {visibleReplies.length > 0 && (
        <div className="mt-2 space-y-2">
          {visibleReplies.map((reply) => (
            <CommentItem
              key={reply.id}
              comment={reply}
              currentUserId={currentUserId}
              isReply
              onReply={onReply}
              onLike={onLike}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}

      {/* Load more replies */}
      {!isReply && hiddenRepliesCount > 0 && (
        <button
          onClick={handleLoadMoreReplies}
          disabled={loadingReplies}
          className="ml-6 xs:ml-8 mt-2 text-[11px] text-text-muted hover:text-text-secondary transition"
        >
          {loadingReplies
            ? 'Cargando...'
            : `Ver ${hiddenRepliesCount} ${hiddenRepliesCount === 1 ? 'respuesta' : 'respuestas'} más`}
        </button>
      )}

      {/* Report modal */}
      {showReportModal && (
        <ReportModal
          commentId={comment.id}
          onClose={() => setShowReportModal(false)}
          onSuccess={() => setReported(true)}
        />
      )}
    </div>
  )
}

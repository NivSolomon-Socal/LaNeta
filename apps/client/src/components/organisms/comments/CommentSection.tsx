'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { MessageCircle } from 'lucide-react'
import {
  getEventComments,
  getCommentReplies,
  createComment,
  toggleLike,
  deleteComment as apiDeleteComment,
  type Comment,
} from '@/services/comments/api'
import { useCommentSocket } from '@/hooks/useCommentSocket'
import { CommentItem } from './CommentItem'
import { CommentInput } from './CommentInput'
import { addLoadedReplies, commentsViewer, createLikeQueue, flipLike, setLiked, updateComment } from './comment-state'
import { shouldLoadMore } from './load-more'
import { createLatestGuard } from '@/lib/latest-request'

interface CommentSectionProps {
  eventId: string
  eventName?: string
  eventLeague?: string
  eventDate?: string
}

type SortMode = 'newest' | 'top'

export function CommentSection({
  eventId,
  eventName,
  eventLeague,
  eventDate,
}: CommentSectionProps) {
  const { isLoaded, isSignedIn, getToken } = useAuth()
  const viewer = commentsViewer({ isLoaded, isSignedIn })
  const { user } = useUser()
  const [comments, setComments] = useState<Comment[]>([])
  const [sort, setSort] = useState<SortMode>('newest')
  const [hasMore, setHasMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [loadMoreFailed, setLoadMoreFailed] = useState(false)
  const loadMoreRef = useRef<HTMLDivElement>(null)
  const fetchGuard = useRef(createLatestGuard())
  const likeQueue = useRef(createLikeQueue())

  // ── Fetch comments ──
  const fetchComments = useCallback(
    async (cursor?: string) => {
      const isCurrent = fetchGuard.current.start()
      try {
        if (cursor) setLoadingMore(true)
        else setLoading(true)
        setError('')
        setLoadMoreFailed(false)

        const token = viewer === 'signed-in' ? await getToken() : null
        const data = await getEventComments(eventId, { cursor, sort, limit: 20 }, token)
        if (!isCurrent()) return // a newer sort/event request replaced this one

        if (cursor) {
          setComments((prev) => [...prev, ...data.comments])
        } else {
          setComments(data.comments)
        }
        setHasMore(data.hasMore)
        setNextCursor(data.nextCursor)
      } catch (err: any) {
        if (!isCurrent()) return
        console.error('Failed to load comments:', err)
        setError('Error al cargar comentarios')
        if (cursor) setLoadMoreFailed(true)
      } finally {
        if (isCurrent()) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [eventId, sort, viewer, getToken]
  )

  // Initial fetch + re-fetch on sort change, once auth has loaded (see commentsViewer)
  useEffect(() => {
    if (viewer !== 'wait') fetchComments()
  }, [viewer, fetchComments])

  // Intersection observer for infinite scroll
  useEffect(() => {
    const el = loadMoreRef.current
    if (!el) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          nextCursor &&
          shouldLoadMore({ hasMore, loadingMore, nextCursor, loadMoreFailed })
        ) {
          fetchComments(nextCursor)
        }
      },
      { threshold: 0 }
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, loadingMore, nextCursor, loadMoreFailed, fetchComments])

  // ── Socket.io real-time ──
  useCommentSocket(eventId, {
    onNewComment: useCallback(
      ({ comment, parentId }: { comment: Comment; parentId: string | null }) => {
        if (comment.userId === user?.id) return

        if (parentId) {
          setComments((prev) =>
            prev.map((c) =>
              c.id === parentId
                ? {
                    ...c,
                    replies: [...(c.replies || []), comment],
                    repliesCount: c.repliesCount + 1,
                  }
                : c
            )
          )
        } else if (sort === 'newest') {
          setComments((prev) => [comment, ...prev])
        }
      },
      [user?.id, sort]
    ),

    onDeleteComment: useCallback(
      ({ commentId, parentId }: { commentId: string; parentId: string | null }) => {
        if (parentId) {
          setComments((prev) =>
            prev.map((c) =>
              c.id === parentId
                ? {
                    ...c,
                    replies: (c.replies || []).filter((r) => r.id !== commentId),
                    repliesCount: Math.max(0, c.repliesCount - 1),
                  }
                : c
            )
          )
        } else {
          setComments((prev) => prev.filter((c) => c.id !== commentId))
        }
      },
      []
    ),

    onLikeComment: useCallback(() => {
      // Could refresh — keeping simple for now
    }, []),
  })

  // ── Handlers ──
  const handleSubmitComment = useCallback(
    async (content: string) => {
      const token = await getToken()
      if (!token) return

      // Optimistic insert
      const tempId = `temp-${Date.now()}`
      const optimistic: Comment = {
        id: tempId,
        eventId,
        eventName: eventName || '',
        eventLeague: eventLeague || '',
        eventDate: eventDate || null,
        userId: user?.id || '',
        user: {
          id: user?.id || '',
          clerkId: user?.clerkId || '',
          firstName: user?.firstName || '',
          lastName: user?.lastName || '',
          imageUrl: user?.imageUrl || '',
        },
        parentId: null,
        content,
        status: 'active',
        likesCount: 0,
        repliesCount: 0,
        replies: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }

      setComments((prev) => [optimistic, ...prev])

      try {
        const created = await createComment(
          { eventId, content, eventName, eventLeague, eventDate },
          token
        )
        setComments((prev) => prev.map((c) => (c.id === tempId ? created : c)))
      } catch (err: any) {
        setComments((prev) => prev.filter((c) => c.id !== tempId))
        setError(err.message || 'Error al publicar comentario')
        setTimeout(() => setError(''), 3000)
      }
    },
    [eventId, eventName, eventLeague, eventDate, user, getToken]
  )

  const handleSubmitReply = useCallback(
    async (parentId: string, content: string) => {
      const token = await getToken()
      if (!token) return

      try {
        const reply = await createComment(
          { eventId, content, parentId, eventName, eventLeague, eventDate },
          token
        )
        setComments((prev) =>
          prev.map((c) =>
            c.id === parentId
              ? {
                  ...c,
                  replies: [...(c.replies || []), reply],
                  repliesCount: c.repliesCount + 1,
                }
              : c
          )
        )
      } catch (err: any) {
        setError(err.message || 'Error al responder')
        setTimeout(() => setError(''), 3000)
      }
    },
    [eventId, eventName, eventLeague, eventDate, getToken]
  )

  // "Ver más": the replies go into the parent's list, where likes and deletes find them.
  const handleLoadReplies = useCallback(
    async (parentId: string, cursor?: string): Promise<string | null> => {
      const token = isSignedIn ? await getToken() : null
      const data = await getCommentReplies(parentId, cursor, token)
      setComments((prev) => addLoadedReplies(prev, parentId, data.replies))
      return data.replies.at(-1)?.id ?? null
    },
    [isSignedIn, getToken]
  )

  const handleToggleLike = useCallback(
    async (commentId: string) => {
      const token = await getToken()
      if (!token) return

      // Optimistic
      setComments((prev) => updateComment(prev, commentId, flipLike))

      try {
        // Calls go out one at a time in tap order; only the latest tap's answer
        // wins over the guesses above (an earlier one is already outdated).
        const { value, isLatest } = await likeQueue.current.run(commentId, () => toggleLike(commentId, token))
        if (isLatest) setComments((prev) => setLiked(prev, commentId, value.liked))
      } catch {
        fetchComments()
      }
    },
    [getToken, fetchComments]
  )

  const handleDeleteComment = useCallback(
    async (commentId: string, parentId?: string | null) => {
      const token = await getToken()
      if (!token) return

      try {
        await apiDeleteComment(commentId, token)
        if (parentId) {
          setComments((prev) =>
            prev.map((c) =>
              c.id === parentId
                ? {
                    ...c,
                    replies: (c.replies || []).filter((r) => r.id !== commentId),
                    repliesCount: Math.max(0, c.repliesCount - 1),
                  }
                : c
            )
          )
        } else {
          setComments((prev) => prev.filter((c) => c.id !== commentId))
        }
      } catch {
        setError('Error al eliminar comentario')
        setTimeout(() => setError(''), 3000)
      }
    },
    [getToken]
  )

  // ── Render ──
  return (
    <div className="w-full space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4 text-text-muted" />
          <h3 className="text-sm font-bold text-text-secondary">
            Comentarios
          </h3>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={() => setSort('newest')}
            className={`px-2.5 py-1 text-[10px] font-semibold rounded-full transition ${
              sort === 'newest'
                ? 'bg-green-600 text-white'
                : 'bg-bg-tertiary text-text-muted hover:text-text-secondary'
            }`}
          >
            Recientes
          </button>
          <button
            onClick={() => setSort('top')}
            className={`px-2.5 py-1 text-[10px] font-semibold rounded-full transition ${
              sort === 'top'
                ? 'bg-green-600 text-white'
                : 'bg-bg-tertiary text-text-muted hover:text-text-secondary'
            }`}
          >
            Top
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="text-red-400 text-xs bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {/* Input */}
      {isSignedIn ? (
        <CommentInput
          onSubmit={handleSubmitComment}
          placeholder="Escribe un comentario..."
          userImageUrl={user?.imageUrl}
        />
      ) : (
        <div className="rounded-xl bg-bg-secondary border border-border p-4 text-center text-text-muted text-sm">
          <a href="/sign-in" className="text-green-500 hover:underline font-medium">
            Inicia sesión
          </a>{' '}
          para comentar
        </div>
      )}

      {/* Comments list */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse rounded-xl bg-bg-secondary h-20" />
          ))}
        </div>
      ) : comments.length === 0 ? (
        <div className="text-center text-text-muted py-8 text-sm">
          Sin comentarios aún. ¡Sé el primero!
        </div>
      ) : (
        <div className="space-y-2">
          {comments.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              currentUserId={user?.id}
              onReply={handleSubmitReply}
              onLoadReplies={handleLoadReplies}
              onLike={handleToggleLike}
              onDelete={handleDeleteComment}
            />
          ))}
        </div>
      )}

      {/* Load more trigger */}
      {hasMore && (
        <div ref={loadMoreRef} className="flex justify-center py-4">
          {loadingMore && (
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-border border-t-green-500" />
          )}
          {loadMoreFailed && nextCursor && (
            <button
              onClick={() => fetchComments(nextCursor)}
              className="text-xs font-semibold text-green-500 hover:underline"
            >
              Reintentar
            </button>
          )}
        </div>
      )}
    </div>
  )
}

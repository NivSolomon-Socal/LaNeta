'use client'

import { useEffect, useRef } from 'react'
import { useSocket } from '@/contexts/SocketContext'
import type { Comment } from '@/services/comments/api'

interface CommentSocketEvents {
  onNewComment: (data: { comment: Comment; parentId: string | null }) => void
  onDeleteComment: (data: { commentId: string; parentId: string | null }) => void
  onLikeComment: (data: { commentId: string }) => void
}

export function useCommentSocket(eventId: string, handlers: CommentSocketEvents) {
  const { socket, isConnected } = useSocket()
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers

  useEffect(() => {
    if (!socket || !isConnected || !eventId) return

    socket.emit('join:comments', eventId)

    const onNew = (data: { comment: Comment; parentId: string | null }) => {
      handlersRef.current.onNewComment(data)
    }
    const onDeleted = (data: { commentId: string; parentId: string | null }) => {
      handlersRef.current.onDeleteComment(data)
    }
    const onLiked = (data: { commentId: string }) => {
      handlersRef.current.onLikeComment(data)
    }

    socket.on('comment:new', onNew)
    socket.on('comment:deleted', onDeleted)
    socket.on('comment:liked', onLiked)

    return () => {
      socket.emit('leave:comments', eventId)
      socket.off('comment:new', onNew)
      socket.off('comment:deleted', onDeleted)
      socket.off('comment:liked', onLiked)
    }
  }, [socket, isConnected, eventId])
}

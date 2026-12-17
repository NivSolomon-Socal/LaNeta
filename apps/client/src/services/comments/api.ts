const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

// ── Types ──

export interface CommentUser {
  id: string
  clerkId: string
  firstName: string
  lastName: string
  imageUrl: string
}

export interface Comment {
  id: string
  eventId: string
  eventName: string
  eventLeague: string
  eventDate: string | null
  userId: string
  user: CommentUser
  parentId: string | null
  content: string
  status: 'active' | 'flagged' | 'removed'
  likesCount: number
  repliesCount: number
  replies?: Comment[]
  createdAt: string
  updatedAt: string
  // Whether the signed-in user liked it (sent with a session; absent on new comments)
  isLiked?: boolean
}

export interface CommentsResponse {
  comments: Comment[]
  hasMore: boolean
  nextCursor: string | null
}

export interface RepliesResponse {
  replies: Comment[]
  hasMore: boolean
  nextCursor: string | null
}

// ── Helpers ──

async function apiFetch<T>(
  path: string,
  token: string | null,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  })
  const json = await res.json()
  if (!json.success) throw new Error(json.error?.message || json.error || 'API error')
  return json.data
}

// ── API Functions ──

export async function getEventComments(
  eventId: string,
  params: { cursor?: string; limit?: number; sort?: 'newest' | 'top' } = {},
  token?: string | null
): Promise<CommentsResponse> {
  const searchParams = new URLSearchParams()
  if (params.cursor) searchParams.set('cursor', params.cursor)
  if (params.limit) searchParams.set('limit', String(params.limit))
  if (params.sort) searchParams.set('sort', params.sort)
  const qs = searchParams.toString()
  return apiFetch(`/api/events/${eventId}/comments${qs ? `?${qs}` : ''}`, token || null)
}

export async function createComment(
  data: {
    eventId: string
    content: string
    parentId?: string
    eventName?: string
    eventLeague?: string
    eventDate?: string
  },
  token: string
): Promise<Comment> {
  return apiFetch('/api/comments', token, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export async function toggleLike(
  commentId: string,
  token: string
): Promise<{ liked: boolean }> {
  return apiFetch(`/api/comments/${commentId}/like`, token, { method: 'POST' })
}

export async function deleteComment(
  commentId: string,
  token: string
): Promise<void> {
  return apiFetch(`/api/comments/${commentId}`, token, { method: 'DELETE' })
}

export async function reportComment(
  commentId: string,
  reason: string,
  details: string | undefined,
  token: string
): Promise<void> {
  return apiFetch(`/api/comments/${commentId}/report`, token, {
    method: 'POST',
    body: JSON.stringify({ reason, details }),
  })
}

export async function getCommentReplies(
  commentId: string,
  cursor?: string,
  token?: string | null
): Promise<RepliesResponse> {
  const qs = cursor ? `?cursor=${cursor}` : ''
  return apiFetch(`/api/comments/${commentId}/replies${qs}`, token || null)
}

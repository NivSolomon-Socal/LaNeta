import type { Comment } from '@/services/comments/api'

/** Applies `update` to the comment with `id`, whether top-level or one of its replies. */
export function updateComment(
  comments: Comment[],
  id: string,
  update: (comment: Comment) => Comment
): Comment[] {
  return comments.map((c) => {
    if (c.id === id) return update(c)
    if (c.replies?.some((r) => r.id === id)) {
      return { ...c, replies: c.replies.map((r) => (r.id === id ? update(r) : r)) }
    }
    return c
  })
}

/** Flips the like on one comment: heart and count together. */
export function flipLike(comment: Comment): Comment {
  const liked = !!comment.isLiked
  return { ...comment, isLiked: !liked, likesCount: Math.max(0, comment.likesCount + (liked ? -1 : 1)) }
}

/**
 * Makes a comment match the server's answer to a like call (`liked`), so a
 * guess made before the answer (or a stale `isLiked`) can't leave the heart wrong.
 */
export function setLiked(comments: Comment[], id: string, liked: boolean): Comment[] {
  return updateComment(comments, id, (c) => (!!c.isLiked === liked ? c : flipLike(c)))
}

/** `incoming` replies added after `existing` ones, skipping ids already held. */
export function mergeReplies(existing: Comment[], incoming: Comment[]): Comment[] {
  const seen = new Set(existing.map((r) => r.id))
  const added = incoming.filter((r) => {
    if (seen.has(r.id)) return false
    seen.add(r.id)
    return true
  })
  return added.length === 0 ? existing : [...existing, ...added]
}

/** Puts replies fetched with "Ver más" into the parent's own list, so likes and deletes reach them. */
export function addLoadedReplies(comments: Comment[], parentId: string, incoming: Comment[]): Comment[] {
  return comments.map((c) => (c.id === parentId ? { ...c, replies: mergeReplies(c.replies || [], incoming) } : c))
}

/** How many replies the list endpoint sends with each comment. */
export const REPLY_PREVIEW = 3

/**
 * Where "Ver más" continues from. Not simply the last reply held: a reply that
 * arrived live is newer than the ones still hidden, so continuing after it would
 * skip them. After a load it is that page's last reply; before, the last of the
 * preview. No cursor (undefined) starts from the first reply; merging drops repeats.
 */
export function repliesCursor(replies: Comment[], loadedCursor: string | null): string | undefined {
  return loadedCursor ?? replies[REPLY_PREVIEW - 1]?.id
}

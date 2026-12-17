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
 * The preview's last reply as the server sent it, read once when the comment
 * first shows. Later changes to the held list (a live or own reply added, a
 * preview reply deleted) must not move it: position 3 of the current list
 * could then be a reply newer than the hidden ones. Undefined when the preview
 * is not full (no cursor starts from the first reply; merging drops repeats).
 */
export function previewCursor(replies: Comment[] | undefined): string | undefined {
  return replies?.[REPLY_PREVIEW - 1]?.id
}

/**
 * Where "Ver más" continues from: after a load, that page's last reply; before,
 * the preview's last reply from `previewCursor`. Never the last reply held: a
 * reply that arrived live is newer than the ones still hidden. A deleted reply
 * still works as a cursor (deletes are soft on the server).
 */
export function repliesCursor(preview: string | undefined, loadedCursor: string | null): string | undefined {
  return loadedCursor ?? preview
}

/**
 * Sends like calls for one comment one at a time, in tap order, so the server
 * handles them in that order, and says whether an answer belongs to the latest
 * tap. Only that answer should touch the screen: an earlier one is already
 * outdated, and applying it last would leave the heart wrong.
 */
export function createLikeQueue() {
  const queues = new Map<string, { tail: Promise<unknown>; latest: number }>()
  return {
    run<T>(id: string, call: () => Promise<T>): Promise<{ value: T; isLatest: boolean }> {
      const q = queues.get(id) ?? { tail: Promise.resolve(), latest: 0 }
      queues.set(id, q)
      const seq = ++q.latest
      const result = q.tail.then(call)
      q.tail = result.catch(() => undefined)
      return result.then((value) => ({ value, isLatest: seq === q.latest }))
    },
  }
}

/**
 * Who the comment list is fetched for. While auth is still loading the answer is
 * "wait": a fetch sent then goes out without a token, so every heart starts
 * unliked (and a tap in that moment acts on the wrong state) until a refetch.
 */
export function commentsViewer(auth: { isLoaded: boolean; isSignedIn?: boolean }): 'wait' | 'anonymous' | 'signed-in' {
  if (!auth.isLoaded) return 'wait'
  return auth.isSignedIn ? 'signed-in' : 'anonymous'
}

import { describe, expect, it } from 'vitest'
import type { Comment } from '@/services/comments/api'
import {
  addLoadedReplies,
  commentsViewer,
  createLikeQueue,
  flipLike,
  mergeReplies,
  previewCursor,
  repliesCursor,
  setLiked,
  updateComment,
} from './comment-state'

const make = (id: string, extra: Partial<Comment> = {}): Comment =>
  ({ id, likesCount: 0, repliesCount: 0, replies: [], ...extra }) as Comment

describe('flipLike', () => {
  it('likes and unlikes, keeping the count in step and never below 0', () => {
    expect(flipLike(make('a', { likesCount: 2 }))).toMatchObject({ isLiked: true, likesCount: 3 })
    expect(flipLike(make('a', { likesCount: 3, isLiked: true }))).toMatchObject({ isLiked: false, likesCount: 2 })
    expect(flipLike(make('a', { likesCount: 0, isLiked: true }))).toMatchObject({ isLiked: false, likesCount: 0 })
  })
})

describe('updateComment', () => {
  it('updates a top-level comment or a reply and leaves the rest', () => {
    const list = [make('a', { replies: [make('r1'), make('r2')] }), make('b')]
    const reply = updateComment(list, 'r2', (c) => ({ ...c, content: 'x' }))
    expect(reply[0]!.replies!.map((r) => r.content)).toEqual([undefined, 'x'])
    expect(reply[1]).toBe(list[1])
    expect(updateComment(list, 'b', (c) => ({ ...c, content: 'y' }))[1]!.content).toBe('y')
  })
})

describe('setLiked', () => {
  it("follows the server's answer: a stale unliked heart becomes liked", () => {
    const list = [make('a', { likesCount: 4 })]
    expect(setLiked(list, 'a', true)[0]).toMatchObject({ isLiked: true, likesCount: 5 })
  })

  it('does nothing when the screen already agrees with the server', () => {
    const list = [make('a', { likesCount: 1, isLiked: true })]
    expect(setLiked(list, 'a', true)).toEqual(list)
  })

  it('corrects an optimistic guess on a reply', () => {
    // Screen guessed "liked" (tap on a stale empty heart) but the server removed the like.
    const list = [make('a', { replies: [make('r', { likesCount: 3, isLiked: true })] })]
    expect(setLiked(list, 'r', false)[0]!.replies![0]).toMatchObject({ isLiked: false, likesCount: 2 })
  })
})

describe('mergeReplies / addLoadedReplies', () => {
  it('appends new replies and skips ids already held', () => {
    const held = [make('r1'), make('r2')]
    expect(mergeReplies(held, [make('r2'), make('r3'), make('r3')]).map((r) => r.id)).toEqual(['r1', 'r2', 'r3'])
    expect(mergeReplies(held, [make('r1')])).toBe(held)
  })

  it("puts loaded replies in the parent's list, so a later like or delete reaches them", () => {
    const list = [make('a', { repliesCount: 5, replies: [make('r1'), make('r2'), make('r3')] }), make('b')]
    const loaded = addLoadedReplies(list, 'a', [make('r4'), make('r5')])
    expect(loaded[0]!.replies!.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
    expect(loaded[1]).toBe(list[1])
    const liked = setLiked(loaded, 'r4', true)
    expect(liked[0]!.replies![3]).toMatchObject({ isLiked: true, likesCount: 1 })
  })
})

describe('previewCursor / repliesCursor', () => {
  const preview = [make('r1'), make('r2'), make('r3')]

  it("continues after the preview's last reply until a page is loaded", () => {
    expect(repliesCursor(previewCursor(preview), null)).toBe('r3')
  })

  it('continues after the last page loaded once there is one', () => {
    expect(repliesCursor(previewCursor(preview), 'r5')).toBe('r5')
  })

  it('starts from the beginning when the preview is not full', () => {
    expect(previewCursor([make('r1')])).toBeUndefined()
    expect(previewCursor(undefined)).toBeUndefined()
    expect(repliesCursor(undefined, null)).toBeUndefined()
  })

  it('keeps the preview cursor after an own reply is added and a preview reply deleted', () => {
    // Read once from the server's preview; the held list later becomes [r2, r3, mine].
    const cursor = previewCursor(preview)
    const held = [make('r2'), make('r3'), make('mine')]
    expect(repliesCursor(cursor, null)).toBe('r3')
    expect(previewCursor(held)).toBe('mine') // what reading the current list would wrongly give
  })
})

describe('createLikeQueue', () => {
  function deferred<T>() {
    let resolve!: (v: T) => void
    const promise = new Promise<T>((r) => (resolve = r))
    return { promise, resolve }
  }

  it('sends calls for one comment one at a time, in tap order', async () => {
    const queue = createLikeQueue()
    const first = deferred<{ liked: boolean }>()
    const started: string[] = []
    const a = queue.run('c', () => (started.push('1'), first.promise))
    const b = queue.run('c', async () => (started.push('2'), { liked: false }))
    await Promise.resolve()
    expect(started).toEqual(['1']) // the second waits for the first answer
    first.resolve({ liked: true })
    expect(await a).toEqual({ value: { liked: true }, isLatest: false })
    expect(await b).toEqual({ value: { liked: false }, isLatest: true })
    expect(started).toEqual(['1', '2'])
  })

  it('does not hold up other comments, and keeps going after a failed call', async () => {
    const queue = createLikeQueue()
    const stuck = deferred<{ liked: boolean }>()
    void queue.run('a', () => stuck.promise)
    expect(await queue.run('b', async () => ({ liked: true }))).toMatchObject({ isLatest: true })
    const failed = queue.run('c', () => Promise.reject(new Error('net')))
    const next = queue.run('c', async () => ({ liked: true }))
    await expect(failed).rejects.toThrow('net')
    expect(await next).toEqual({ value: { liked: true }, isLatest: true })
  })
})

describe('new reply on a comment with 3 replies', () => {
  it('is held once even after "Ver más" returns it again', () => {
    const list = [make('a', { repliesCount: 4, replies: [make('r1'), make('r2'), make('r3')] })]
    const withLive = [{ ...list[0]!, repliesCount: 5, replies: [...list[0]!.replies!, make('live')] }]
    const loaded = addLoadedReplies(withLive, 'a', [make('live'), make('r5')])
    expect(loaded[0]!.replies!.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'live', 'r5'])
  })
})

describe('commentsViewer', () => {
  it('waits while auth is loading, even if a stale isSignedIn says signed in', () => {
    expect(commentsViewer({ isLoaded: false })).toBe('wait')
    expect(commentsViewer({ isLoaded: false, isSignedIn: true })).toBe('wait')
  })

  it('fetches with the token when signed in, without one when signed out', () => {
    expect(commentsViewer({ isLoaded: true, isSignedIn: true })).toBe('signed-in')
    expect(commentsViewer({ isLoaded: true, isSignedIn: false })).toBe('anonymous')
  })
})

import { describe, expect, it } from 'vitest'
import type { Comment } from '@/services/comments/api'
import { flipLike, setLiked, updateComment } from './comment-state'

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

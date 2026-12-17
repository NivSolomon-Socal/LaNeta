import { describe, expect, it } from 'vitest'
import { shouldLoadMore } from './load-more'

const ready = { hasMore: true, loadingMore: false, nextCursor: 'c1', loadMoreFailed: false }

describe('shouldLoadMore', () => {
  it('loads when there is a next page and nothing is in flight', () => {
    expect(shouldLoadMore(ready)).toBe(true)
  })

  it('does not load again after a failed load (no retry loop)', () => {
    expect(shouldLoadMore({ ...ready, loadMoreFailed: true })).toBe(false)
  })

  it('does not load with no next page, no cursor, or a load in flight', () => {
    expect(shouldLoadMore({ ...ready, hasMore: false })).toBe(false)
    expect(shouldLoadMore({ ...ready, nextCursor: null })).toBe(false)
    expect(shouldLoadMore({ ...ready, loadingMore: true })).toBe(false)
  })
})

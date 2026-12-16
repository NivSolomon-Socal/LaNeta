/**
 * Whether the infinite-scroll sentinel should ask for the next page. After a
 * failed load it must not: the sentinel is still on screen, so asking again
 * straight away would loop and burn the user's request limit. The user retries
 * with a button instead.
 */
export function shouldLoadMore(state: {
  hasMore: boolean
  loadingMore: boolean
  nextCursor: string | null
  loadMoreFailed: boolean
}): boolean {
  return state.hasMore && !state.loadingMore && !!state.nextCursor && !state.loadMoreFailed
}

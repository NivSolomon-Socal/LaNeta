/**
 * Ignore outdated async results: call `start()` before each request; the returned
 * function says whether that request is still the latest one. Calling `cancel()`
 * (e.g. on unmount) outdates all pending requests.
 */
export function createLatestGuard() {
  let current = 0
  return {
    start(): () => boolean {
      const id = ++current
      return () => id === current
    },
    cancel() {
      current++
    },
  }
}

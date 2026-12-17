type GetToken = () => Promise<string | null>

// socket.io calls an `auth` function on every connection attempt, including automatic
// reconnects, so each attempt sends a fresh (non-expired) token instead of the first one.
export function buildSocketAuth(getToken: GetToken, clerkId: string) {
  return (cb: (data: { token?: string; clerkId: string }) => void) => {
    getToken()
      .then(token => cb({ token: token ?? undefined, clerkId }))
      .catch(() => cb({ clerkId }))
  }
}

interface RetryableSocket {
  readonly active: boolean
  connect(): unknown
  on(event: 'connect' | 'connect_error', listener: () => void): unknown
  off(event: 'connect' | 'connect_error', listener: () => void): unknown
}

// When the server refuses a connection (e.g. no token because getToken() failed), socket.io
// gives up for good (`socket.active` is false) and never reconnects on its own. Retry with a
// growing delay (1s, 2s, 4s ... up to `maxDelayMs`) until a connection succeeds; the next
// attempt calls the `auth` function again, so it fetches a new token. Returns a stop function.
export function retryRefusedConnections(socket: RetryableSocket, baseDelayMs = 1000, maxDelayMs = 30000) {
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const onError = () => {
    if (socket.active || timer) return // a transport error: socket.io's own reconnect handles it
    const delay = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs)
    attempt++
    timer = setTimeout(() => {
      timer = null
      socket.connect()
    }, delay)
  }
  const onConnect = () => {
    attempt = 0
  }

  socket.on('connect_error', onError)
  socket.on('connect', onConnect)

  return () => {
    if (timer) clearTimeout(timer)
    timer = null
    socket.off('connect_error', onError)
    socket.off('connect', onConnect)
  }
}

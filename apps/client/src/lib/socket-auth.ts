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

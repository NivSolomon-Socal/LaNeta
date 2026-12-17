import { io, Socket } from "socket.io-client";

const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4100";

/** Delays before retrying a connection the worker refused (an expired token, a restart). */
const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

let socket: Socket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Connects to apps/worker and joins the admin room. Clerk tokens last a minute, so
 * the token is fetched again for every connection attempt (socket.io calls `auth`
 * each time), and a refused connection, which socket.io doesn't retry, is retried
 * with a backoff.
 */
export const initSocket = (getToken: () => Promise<string | null>, clerkId: string): Socket => {
  if (socket) return socket;

  let attempt = 0;
  const s = io(SOCKET_URL, {
    transports: ["polling", "websocket"],
    auth: (cb) => {
      getToken()
        .then((token) => cb({ token, clerkId }))
        .catch(() => cb({ clerkId }));
    },
  });
  socket = s;

  s.on("connect", () => {
    attempt = 0;
    s.emit("join:admin");
  });

  s.on("connect_error", () => {
    // socket.io retries a dropped connection itself, but not one the server refused.
    if (s.active || socket !== s) return;
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    attempt += 1;
    retryTimer = setTimeout(() => {
      if (socket === s) s.connect();
    }, delay);
  });

  return s;
};

export const getSocket = (): Socket | null => socket;

export const disconnectSocket = () => {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};

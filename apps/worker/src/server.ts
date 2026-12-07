import { createServer, type Server as HttpServer } from "node:http";
import { removePresence, touchPresence } from "@laneta/core/realtime";
import { rooms, type ClientToServerEvents, type ServerToClientEvents } from "@laneta/types";
import { createAdapter } from "@socket.io/redis-adapter";
import type { Redis } from "ioredis";
import { Server, type Socket } from "socket.io";
import type { TokenVerifier } from "./auth";

export interface WorkerDeps {
  /** Used for the adapter and presence; duplicated internally for pub/sub. */
  redis: Redis;
  verifyToken: TokenVerifier;
  /** Role of the user, for the join:admin gate. */
  getRole: (clerkId: string) => Promise<string | null>;
  /** Called on every connection (the old server stamped lastSignedInAt). */
  onUserOnline?: (clerkId: string) => Promise<void>;
  corsOrigin?: string[] | boolean;
  heartbeatMs?: number;
}

type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents> & { data: { clerkId: string } };

const isAdminRole = (role: string | null) => role === "admin" || role === "superadmin";

export function createWorkerServer(deps: WorkerDeps) {
  const httpServer: HttpServer = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
    } else {
      res.writeHead(404).end();
    }
  });

  const pub = deps.redis.duplicate();
  const sub = deps.redis.duplicate();
  for (const c of [pub, sub]) c.on("error", (e) => console.warn("[worker] redis:", e.message));

  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: deps.corsOrigin ?? false, credentials: true },
    path: "/socket.io",
    transports: ["polling", "websocket"],
    adapter: createAdapter(pub, sub),
  });

  // The clerkId comes from the verified token, never from what the client says.
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) return next(new Error("Authentication required"));
    const clerkId = await deps.verifyToken(token);
    if (!clerkId) return next(new Error("Authentication failed"));
    socket.data.clerkId = clerkId;
    next();
  });

  const live = new Map<string, string>(); // socketId -> clerkId, this process only, for the heartbeat

  io.on("connection", (raw) => {
    const socket = raw as AppSocket;
    const { clerkId } = socket.data;
    live.set(socket.id, clerkId);

    void touchPresence(deps.redis, clerkId, socket.id).catch(warn);
    void deps.onUserOnline?.(clerkId).catch(warn);
    void socket.join(rooms.user(clerkId));

    socket.on("disconnect", () => {
      live.delete(socket.id);
      void removePresence(deps.redis, clerkId, socket.id).catch(warn);
    });
    socket.on("ping", () => void socket.emit("pong", { timestamp: Date.now() }));
    socket.on("subscribe:alerts", (p) => {
      if (p?.sportsAlerts) void socket.join(rooms.sportsAlerts);
    });
    socket.on("unsubscribe:alerts", (p) => {
      if (p?.sportsAlerts) void socket.leave(rooms.sportsAlerts);
    });
    socket.on("join:comments", (eventId) => {
      if (typeof eventId === "string" && eventId) void socket.join(rooms.comments(eventId));
    });
    socket.on("leave:comments", (eventId) => {
      if (typeof eventId === "string" && eventId) void socket.leave(rooms.comments(eventId));
    });
    socket.on("join:admin", async () => {
      try {
        if (isAdminRole(await deps.getRole(clerkId))) {
          await socket.join(rooms.admin);
          socket.emit("admin:joined", { success: true, timestamp: Date.now() });
        }
      } catch (error) {
        warn(error);
      }
    });

    socket.emit("connected", { message: "Connected to Laneta notifications", timestamp: Date.now() });
  });

  // Keeps this process's sockets "online" in Redis; a crashed worker's entries just expire.
  const heartbeat = setInterval(() => {
    for (const [socketId, clerkId] of live) void touchPresence(deps.redis, clerkId, socketId).catch(warn);
  }, deps.heartbeatMs ?? 20_000);
  heartbeat.unref();

  async function close(): Promise<void> {
    clearInterval(heartbeat);
    // Drop our sockets' presence right away instead of waiting for the TTL.
    await Promise.allSettled([...live].map(([id, clerkId]) => removePresence(deps.redis, clerkId, id)));
    await io.close();
    pub.disconnect();
    sub.disconnect();
  }

  return { httpServer, io, close };
}

function warn(error: unknown): void {
  console.warn("[worker]", (error as Error)?.message ?? error);
}

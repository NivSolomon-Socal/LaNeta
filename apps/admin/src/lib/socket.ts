import { io, Socket } from "socket.io-client";

const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

let socket: Socket | null = null;

export const initSocket = (token: string, clerkId: string): Socket => {
  if (socket?.connected) {
    return socket;
  }

  socket = io(SOCKET_URL, {
    auth: { token, clerkId },
    transports: ["polling", "websocket"],
  });

  socket.on("connect", () => {
    console.log("[Admin Socket] Connected");
    // Request to join admin room
    socket?.emit("join:admin");
  });

  socket.on("admin:joined", () => {
    console.log("[Admin Socket] Joined admin room");
  });

  socket.on("disconnect", () => {
    console.log("[Admin Socket] Disconnected");
  });

  return socket;
};

export const getSocket = (): Socket | null => socket;

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};

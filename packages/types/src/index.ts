/**
 * Socket.io contracts shared by apps/api (publishes), apps/worker (delivers)
 * and the browsers (client, admin). Types only, no runtime code except the
 * room-name helpers, which both sides must spell identically.
 */

/** Every room name goes through here, so publisher and worker can't drift apart. */
export const rooms = {
  user: (clerkId: string) => `user:${clerkId}` as const,
  comments: (eventId: string) => `comments:${eventId}` as const,
  admin: "admin",
  sportsAlerts: "alerts:sports",
} as const;

export type Room = ReturnType<typeof rooms.user> | ReturnType<typeof rooms.comments> | "admin" | "alerts:sports";

/** Events the server pushes to browsers: name -> payload (the server adds `timestamp` on send). */
export interface ServerEventPayloads {
  connected: { message: string };
  pong: object;
  "admin:joined": { success: true };
  notification: { id?: string; type?: string; title?: string; message: string; [key: string]: unknown };
  system: { message: string; [key: string]: unknown };

  // Comment room
  "comment:new": { eventId: string; comment: unknown };
  "comment:deleted": { eventId: string; commentId: string };
  "comment:liked": { eventId: string; commentId: string; likes?: number };

  // Rewards (to the user)
  "rewards:points_earned": { points: number; reason?: string; [key: string]: unknown };
  "rewards:post_submission_reviewed": { [key: string]: unknown };
  "rewards:claim_fulfilled": { [key: string]: unknown };
  "rewards:claim_rejected": { [key: string]: unknown };
  "rewards:claim_failed": { [key: string]: unknown };

  // Admin room
  "user:created": { [key: string]: unknown };
  "campaign:progress": { [key: string]: unknown };
  "email:delivered": { [key: string]: unknown };
  "tremendous:order:updated": { [key: string]: unknown };
  "support:new_message": { [key: string]: unknown };
  "segment:updated": { [key: string]: unknown };
  "report:generated": { [key: string]: unknown };
  "hotgames:updated": { [key: string]: unknown };
  "scheduler:completed": { [key: string]: unknown };
  "audit:action": { [key: string]: unknown };
  "watchlist:updated": { [key: string]: unknown };
}

/** Socket.io listener typing: each handler receives the payload plus the server's timestamp. */
export type ServerToClientEvents = {
  [E in keyof ServerEventPayloads]: (data: ServerEventPayloads[E] & { timestamp: number }) => void;
};

/** Events browsers send to the server. */
export interface ClientToServerEvents {
  ping: () => void;
  "subscribe:alerts": (preferences?: { sportsAlerts?: boolean }) => void;
  "unsubscribe:alerts": (preferences?: { sportsAlerts?: boolean }) => void;
  "join:comments": (eventId: string) => void;
  "leave:comments": (eventId: string) => void;
  "join:admin": () => void;
}

export type ServerEventName = keyof ServerEventPayloads;

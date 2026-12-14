import { emitToAdmins, emitToAll, getConnectionCount, getSocketCountsByUser } from "../realtime";

/** One signed-in user with live Socket.io connections, by Clerk id (what laneta-server's socketService tracked). */
export interface OnlineUser {
  clerkId: string;
  socketCount: number;
}

/**
 * What every connected user receives. Nothing about the admin who sent it
 * (laneta-server sent their email as sentBy); that is in the audit row.
 */
export interface BroadcastNotification {
  title: string;
  message: string;
  type: string;
}

/** One `audit:action` event: the AuditLog row it announces (the admin app only refetches the log). */
export interface AuditActionEvent {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  adminId: string | null;
  createdAt: Date;
}

/**
 * What the admin routes need from the realtime layer. The default is
 * `realtimeAdminGateway` (`@laneta/core/realtime`: presence in Redis, events
 * published to the worker's Socket.io servers). Tests swap it with
 * `setRealtimeAdminGateway`.
 */
export interface RealtimeAdminGateway {
  /** Users connected right now (empty when nobody is). */
  getOnlineUsers(): Promise<OnlineUser[]>;
  /** Total Socket.io connections, tabs included. */
  getConnectionCount(): Promise<number>;
  /** Emits the `notification` event to everyone; resolves with how many users were connected. */
  broadcastNotification(notification: BroadcastNotification): Promise<number>;
  /** Emits the `audit:action` event to the admin room (the audit-log feed). */
  emitAuditAction(entry: AuditActionEvent): Promise<void>;
}

/** Nobody connected: 0 online, broadcasts accepted but delivered to no one, audit events dropped. */
export const noopRealtimeGateway: RealtimeAdminGateway = {
  getOnlineUsers: async () => [],
  getConnectionCount: async () => 0,
  broadcastNotification: async () => 0,
  emitAuditAction: async () => {},
};

/**
 * The real one. Reads and publishes never throw (a Redis outage reads as nobody
 * online and drops the event), as laneta-server's socketService did.
 */
export const realtimeAdminGateway: RealtimeAdminGateway = {
  async getOnlineUsers() {
    return Object.entries(await getSocketCountsByUser()).map(([clerkId, socketCount]) => ({ clerkId, socketCount }));
  },
  getConnectionCount,
  async broadcastNotification(notification) {
    // Only these fields, so nothing else a caller passes ever reaches users.
    const { title, message, type } = notification;
    emitToAll("notification", { title, message, type });
    // laneta-server: recipientCount = users online when it was sent.
    return Object.keys(await getSocketCountsByUser()).length;
  },
  async emitAuditAction(entry) {
    emitToAdmins("audit:action", { ...entry, createdAt: entry.createdAt.toISOString() });
  },
};

let gateway: RealtimeAdminGateway = realtimeAdminGateway;

export function getRealtimeAdminGateway(): RealtimeAdminGateway {
  return gateway;
}

/** Swap the gateway (tests); call with no argument to go back to `realtimeAdminGateway`. */
export function setRealtimeAdminGateway(next?: RealtimeAdminGateway): void {
  gateway = next ?? realtimeAdminGateway;
}

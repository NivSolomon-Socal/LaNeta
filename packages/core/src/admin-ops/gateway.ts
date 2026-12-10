/** One signed-in user with live Socket.io connections, by Clerk id (what laneta-server's socketService tracked). */
export interface OnlineUser {
  clerkId: string;
  socketCount: number;
}

export interface BroadcastNotification {
  title: string;
  message: string;
  type: string;
  sentBy: string | null;
}

/**
 * What the admin routes need from the realtime layer. Socket.io runs in the
 * worker app (not merged yet), which implements this and registers itself with
 * `setRealtimeAdminGateway`; until then the no-op default below is used.
 */
export interface RealtimeAdminGateway {
  /** Users connected right now (empty when nobody is). */
  getOnlineUsers(): Promise<OnlineUser[]>;
  /** Total Socket.io connections, tabs included. */
  getConnectionCount(): Promise<number>;
  /** Emits the `notification` event to everyone; resolves with how many users were connected. */
  broadcastNotification(notification: BroadcastNotification): Promise<number>;
  /** Emits the `audit:action` event to the admin room (the audit-log feed). */
  emitAuditAction(entry: { id: string; action: string; targetType: string | null; targetId: string | null; createdAt: Date }): Promise<void>;
}

/** Nobody connected: 0 online, broadcasts accepted but delivered to no one, audit events dropped. */
export const noopRealtimeGateway: RealtimeAdminGateway = {
  getOnlineUsers: async () => [],
  getConnectionCount: async () => 0,
  broadcastNotification: async () => 0,
  emitAuditAction: async () => {},
};

let gateway: RealtimeAdminGateway = noopRealtimeGateway;

export function getRealtimeAdminGateway(): RealtimeAdminGateway {
  return gateway;
}

/** Register the worker's implementation; call with no argument to go back to the no-op default. */
export function setRealtimeAdminGateway(next?: RealtimeAdminGateway): void {
  gateway = next ?? noopRealtimeGateway;
}

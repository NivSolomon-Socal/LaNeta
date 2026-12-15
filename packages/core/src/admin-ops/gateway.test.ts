import { afterEach, describe, expect, it, vi } from "vitest";
import type { BroadcastNotification } from "./gateway";

const realtime = vi.hoisted(() => ({
  emitToAdmins: vi.fn(),
  emitToAll: vi.fn(),
  getConnectionCount: vi.fn(async () => 0),
  getSocketCountsByUser: vi.fn(async (): Promise<Record<string, number>> => ({})),
}));
vi.mock("../realtime", () => realtime);

const { getRealtimeAdminGateway, noopRealtimeGateway, realtimeAdminGateway, setRealtimeAdminGateway } = await import("./gateway");

afterEach(() => {
  vi.clearAllMocks();
  setRealtimeAdminGateway();
});

describe("realtimeAdminGateway", () => {
  it("is the default, and setRealtimeAdminGateway() goes back to it", () => {
    expect(getRealtimeAdminGateway()).toBe(realtimeAdminGateway);
    setRealtimeAdminGateway(noopRealtimeGateway);
    expect(getRealtimeAdminGateway()).toBe(noopRealtimeGateway);
    setRealtimeAdminGateway();
    expect(getRealtimeAdminGateway()).toBe(realtimeAdminGateway);
  });

  it("online users come from presence, with their socket counts", async () => {
    realtime.getSocketCountsByUser.mockResolvedValueOnce({ user_a: 2, user_b: 1 });
    expect(await realtimeAdminGateway.getOnlineUsers()).toEqual([
      { clerkId: "user_a", socketCount: 2 },
      { clerkId: "user_b", socketCount: 1 },
    ]);
  });

  it("connection count is presence's", async () => {
    realtime.getConnectionCount.mockResolvedValueOnce(7);
    expect(await realtimeAdminGateway.getConnectionCount()).toBe(7);
  });

  it("a broadcast is the notification event to everyone; it resolves with the users online", async () => {
    realtime.getSocketCountsByUser.mockResolvedValueOnce({ user_a: 3, user_b: 1 });
    const notification = { title: "Hi", message: "There", type: "info" };
    expect(await realtimeAdminGateway.broadcastNotification(notification)).toBe(2);
    expect(realtime.emitToAll).toHaveBeenCalledWith("notification", notification);
  });

  it("a broadcast sends only title, message and type, whatever else the caller passes", async () => {
    realtime.getSocketCountsByUser.mockResolvedValueOnce({});
    const withExtra = { title: "Hi", message: "There", type: "info", sentBy: "admin@x.com" } as BroadcastNotification;
    await realtimeAdminGateway.broadcastNotification(withExtra);
    expect(realtime.emitToAll).toHaveBeenCalledWith("notification", { title: "Hi", message: "There", type: "info" });
    expect(JSON.stringify(realtime.emitToAll.mock.calls)).not.toContain("admin@x.com");
  });

  it("audit:action goes to the admin room, with an ISO createdAt", async () => {
    const createdAt = new Date("2026-12-13T10:00:00Z");
    await realtimeAdminGateway.emitAuditAction({ id: "log1", action: "user.ban", targetType: "user", targetId: "u1", adminId: "a1", createdAt });
    expect(realtime.emitToAdmins).toHaveBeenCalledWith("audit:action", {
      id: "log1",
      action: "user.ban",
      targetType: "user",
      targetId: "u1",
      adminId: "a1",
      createdAt: "2026-12-13T10:00:00.000Z",
    });
  });
});

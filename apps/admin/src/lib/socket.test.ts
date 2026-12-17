import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (...args: unknown[]) => void;

class FakeSocket {
  handlers = new Map<string, Handler>();
  active = false;
  connect = vi.fn();
  disconnect = vi.fn();
  emit = vi.fn();
  constructor(public opts: { auth: (cb: (data: object) => void) => void }) {}
  on(event: string, handler: Handler) {
    this.handlers.set(event, handler);
    return this;
  }
  fire(event: string) {
    this.handlers.get(event)?.();
  }
}

const sockets: FakeSocket[] = [];
vi.mock("socket.io-client", () => ({
  io: (_url: string, opts: FakeSocket["opts"]) => {
    const s = new FakeSocket(opts);
    sockets.push(s);
    return s;
  },
}));

const { initSocket, disconnectSocket } = await import("./socket");

describe("initSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = 0;
  });
  afterEach(() => {
    disconnectSocket();
    vi.useRealTimers();
  });

  it("fetches a fresh token for every connection attempt", async () => {
    const getToken = vi.fn().mockResolvedValueOnce("t1").mockResolvedValueOnce("t2");
    initSocket(getToken, "user_1");
    const auth = (cb: (d: object) => void) => sockets[0].opts.auth(cb);

    await expect(new Promise((r) => auth(r))).resolves.toEqual({ token: "t1", clerkId: "user_1" });
    await expect(new Promise((r) => auth(r))).resolves.toEqual({ token: "t2", clerkId: "user_1" });
  });

  it("joins the admin room on connect and reuses the socket", () => {
    const s = initSocket(async () => "t", "user_1");
    expect(initSocket(async () => "t", "user_1")).toBe(s);
    sockets[0].fire("connect");
    expect(sockets[0].emit).toHaveBeenCalledWith("join:admin");
  });

  it("retries a refused connection with a backoff, and stops after disconnect", () => {
    initSocket(async () => "t", "user_1");
    const s = sockets[0];

    s.fire("connect_error");
    vi.advanceTimersByTime(999);
    expect(s.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(s.connect).toHaveBeenCalledTimes(1);

    s.fire("connect_error");
    vi.advanceTimersByTime(2_000);
    expect(s.connect).toHaveBeenCalledTimes(2);

    s.fire("connect_error");
    disconnectSocket();
    vi.advanceTimersByTime(60_000);
    expect(s.connect).toHaveBeenCalledTimes(2);
  });

  it("leaves a dropped connection to socket.io's own reconnection", () => {
    initSocket(async () => "t", "user_1");
    const s = sockets[0];
    s.active = true;
    s.fire("connect_error");
    vi.advanceTimersByTime(60_000);
    expect(s.connect).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSocketAuth, retryRefusedConnections } from "./socket-auth";

const run = (auth: ReturnType<typeof buildSocketAuth>) =>
  new Promise<{ token?: string; clerkId: string }>(res => auth(res));

describe("buildSocketAuth", () => {
  it("fetches a fresh token on every attempt", async () => {
    let n = 0;
    const auth = buildSocketAuth(async () => `t${++n}`, "u1");
    expect(await run(auth)).toEqual({ token: "t1", clerkId: "u1" });
    expect(await run(auth)).toEqual({ token: "t2", clerkId: "u1" });
  });

  it("omits the token when unavailable or getToken fails", async () => {
    expect(await run(buildSocketAuth(async () => null, "u1"))).toEqual({ token: undefined, clerkId: "u1" });
    expect(await run(buildSocketAuth(async () => { throw new Error("x") }, "u1"))).toEqual({ clerkId: "u1" });
  });
});

describe("retryRefusedConnections", () => {
  function fakeSocket() {
    const handlers: Record<string, Array<() => void>> = {};
    return {
      active: false,
      connects: 0,
      connect() { this.connects++; },
      on(e: string, l: () => void) { (handlers[e] ??= []).push(l); },
      off(e: string, l: () => void) { handlers[e] = (handlers[e] ?? []).filter(x => x !== l); },
      emit(e: string) { (handlers[e] ?? []).forEach(l => l()); },
    };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reconnects after a refusal with a growing, capped delay", () => {
    const s = fakeSocket();
    retryRefusedConnections(s, 1000, 3000);
    s.emit("connect_error");
    vi.advanceTimersByTime(999);
    expect(s.connects).toBe(0);
    vi.advanceTimersByTime(1);
    expect(s.connects).toBe(1);
    s.emit("connect_error");
    vi.advanceTimersByTime(2000);
    expect(s.connects).toBe(2);
    s.emit("connect_error");
    vi.advanceTimersByTime(3000); // capped at 3000, not 4000
    expect(s.connects).toBe(3);
  });

  it("resets the delay after a successful connect", () => {
    const s = fakeSocket();
    retryRefusedConnections(s, 1000, 30000);
    s.emit("connect_error");
    vi.advanceTimersByTime(1000);
    s.emit("connect_error");
    vi.advanceTimersByTime(2000);
    s.emit("connect");
    s.emit("connect_error");
    vi.advanceTimersByTime(1000);
    expect(s.connects).toBe(3);
  });

  it("leaves transport errors to socket.io's own reconnect", () => {
    const s = fakeSocket();
    s.active = true;
    retryRefusedConnections(s);
    s.emit("connect_error");
    vi.advanceTimersByTime(60000);
    expect(s.connects).toBe(0);
  });

  it("schedules one retry at a time and stops when told to", () => {
    const s = fakeSocket();
    const stop = retryRefusedConnections(s, 1000);
    s.emit("connect_error");
    s.emit("connect_error");
    vi.advanceTimersByTime(1000);
    expect(s.connects).toBe(1);
    s.emit("connect_error");
    stop();
    vi.advanceTimersByTime(60000);
    expect(s.connects).toBe(1);
    s.emit("connect_error");
    vi.advanceTimersByTime(60000);
    expect(s.connects).toBe(1);
  });
});

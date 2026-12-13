import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HotGameAlertResult } from "../email/hot-game-alert";
import { runHotGameAlerts } from "./run";
import type { HotGame } from "./select";
import { ALERTED_KEEP_AFTER_START_MS, memoryAlertedGamesStore } from "./store";

const now = new Date("2026-12-09T15:00:00Z");
const game = (id: string, start = "2026-12-14T20:00:00Z", score = 70): HotGame => ({ id, name: `Game ${id}`, start_time: start, excitement_score: score });

function fakeSend() {
  const sent: HotGame[][] = [];
  const send = vi.fn(async (games: HotGame[]): Promise<HotGameAlertResult> => {
    sent.push(games);
    return { recipients: 3, batches: 1, emailLogIds: ["l1", "l2", "l3"] };
  });
  return { send, sent };
}

async function seededStore(ids: string[] = []) {
  const store = memoryAlertedGamesStore();
  await store.markSeeded();
  await store.add(ids.map((id) => game(id)), now);
  return store;
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("runHotGameAlerts", () => {
  it("first run at worker start: records every listed game and emails nothing", async () => {
    const store = memoryAlertedGamesStore();
    const { send } = fakeSend();
    const stats = await runHotGameAlerts({ games: [game("a"), game("b", "2026-12-09T20:00:00Z")], store, now, send, startup: true });
    expect(stats).toMatchObject({ mode: "seeded", listed: 2, alerted: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(await store.isSeeded()).toBe(true);
    expect([...(await store.alertedIds())].sort()).toEqual(["a", "b"]);
  });

  it("first scheduled run when the startup run never recorded anything: alerts like any run", async () => {
    const store = memoryAlertedGamesStore();
    const { send, sent } = fakeSend();
    const stats = await runHotGameAlerts({ games: [game("a"), game("soon", "2026-12-10T20:00:00Z")], store, now, send });
    expect(stats).toMatchObject({ mode: "alerted", alerted: 1, alertedIds: ["a"] });
    expect(sent).toEqual([[game("a")]]);
    expect(await store.isSeeded()).toBe(true);
    // The next run, even a startup one, sees a seeded store.
    expect((await runHotGameAlerts({ games: [game("a")], store, now, send, startup: true })).mode).toBe("skipped");
  });

  it("an unseeded first scheduled run with nothing to alert still marks the store seeded", async () => {
    const store = memoryAlertedGamesStore();
    const { send } = fakeSend();
    await runHotGameAlerts({ games: [game("soon", "2026-12-10T20:00:00Z")], store, now, send });
    expect(send).not.toHaveBeenCalled();
    expect(await store.isSeeded()).toBe(true);
  });

  it("startup run after the first one does nothing", async () => {
    const store = await seededStore();
    const { send } = fakeSend();
    const stats = await runHotGameAlerts({ games: [game("new")], store, now, send, startup: true });
    expect(stats.mode).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
    expect(await store.alertedIds()).toEqual(new Set());
  });

  it("emails only the games not alerted before, then remembers them", async () => {
    const store = await seededStore(["old"]);
    const { send, sent } = fakeSend();
    const stats = await runHotGameAlerts({ games: [game("old"), game("new1", undefined, 60), game("new2", undefined, 90)], store, now, send });
    expect(sent).toEqual([[game("new2", undefined, 90), game("new1", undefined, 60)]]);
    expect(stats).toEqual({ listed: 3, mode: "alerted", alerted: 2, alertedIds: ["new2", "new1"], recipients: 3, batches: 1 });
    expect([...(await store.alertedIds())].sort()).toEqual(["new1", "new2", "old"]);

    const again = await runHotGameAlerts({ games: [game("old"), game("new1"), game("new2")], store, now, send });
    expect(again.alerted).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("doesn't send when nothing is new", async () => {
    const store = await seededStore();
    const { send } = fakeSend();
    const stats = await runHotGameAlerts({ games: [game("soon", "2026-12-10T20:00:00Z")], store, now, send });
    expect(stats).toMatchObject({ mode: "alerted", alerted: 0, recipients: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("records games only after the send, so a failed send is picked up again next run", async () => {
    const store = await seededStore();
    const send = vi.fn(async () => {
      throw new Error("Redis is unreachable");
    });
    await expect(runHotGameAlerts({ games: [game("x")], store, now, send })).rejects.toThrow("Redis is unreachable");
    expect((await store.alertedIds()).has("x")).toBe(false);
    const ok = fakeSend();
    expect((await runHotGameAlerts({ games: [game("x")], store, now, send: ok.send })).alerted).toBe(1);
    expect((await store.alertedIds()).has("x")).toBe(true);
  });

  it("forgets games a day after they started", async () => {
    const store = await seededStore();
    await store.add([game("past", "2026-12-07T12:00:00Z")], now);
    expect(store.scores.has("past")).toBe(false);
    await store.add([game("recent", new Date(now.getTime() - ALERTED_KEEP_AFTER_START_MS + 60_000).toISOString())], now);
    expect(store.scores.has("recent")).toBe(true);
  });
});

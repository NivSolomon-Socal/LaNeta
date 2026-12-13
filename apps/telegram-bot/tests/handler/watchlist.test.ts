import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@laneta/db";
import { handleWatchlistToggle } from "../../src/callbacks/watchlistToggle";
import { handleWatchlist } from "../../src/commands/watchlist";
import { setSports } from "../../src/lib/sports";
import { cleanupTestUsers, createTelegramUser, fakeSports, hotGame, makeCtx, topEvent } from "../helpers";

afterEach(async () => {
  setSports(undefined);
  await cleanupTestUsers();
});

const toggle = (user: Awaited<ReturnType<typeof createTelegramUser>>, data: string) => {
  const c = makeCtx(user, { callbackQuery: { data } });
  return handleWatchlistToggle(c.ctx).then(() => c);
};
const items = (userId: string) => prisma.telegramWatchlistItem.findMany({ where: { telegramUserId: userId } });

describe("watchlist", () => {
  it("is empty at first", async () => {
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handleWatchlist(ctx);
    expect(sent[0]!.text).toContain("Aún no tienes partidos guardados");
  });

  it("saves an event with its name, sport and start time from the sport list", async () => {
    setSports(fakeSports({ top: { events: [topEvent(1)] } }).gateway);
    const user = await createTelegramUser();
    const c = await toggle(user, "wl:add:futbol:e1");

    expect(c.answers[0]).toEqual({ text: "Guardado en tu lista." });
    const [row] = await items(user.id);
    expect(row).toMatchObject({ eventId: "e1", sport: "futbol", eventName: "Game 1" });
    expect(row!.startTime.toISOString()).toBe("2026-12-15T03:00:00.000Z");
  });

  it("saves a hot game (scope hot)", async () => {
    setSports(fakeSports({ top: { hotGames: [hotGame(2)] } }).gateway);
    const user = await createTelegramUser();
    await toggle(user, "wl:add:hot:e2");
    expect(await items(user.id)).toMatchObject([{ eventId: "e2", eventName: "Game 2", sport: "futbol" }]);
  });

  it("saves a stub when the event can't be found, or the API fails, or the callback has no scope", async () => {
    const user = await createTelegramUser();
    setSports(fakeSports({ top: { events: [] } }).gateway);
    await toggle(user, "wl:add:futbol:missing");
    setSports(fakeSports({ fail: true }).gateway);
    await toggle(user, "wl:add:futbol:down");
    await toggle(user, "wl:add:legacy-1");
    const rows = await items(user.id);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.eventName === "Partido guardado" && r.sport === "unknown")).toBe(true);
  });

  it("saving twice keeps one row and refreshes it", async () => {
    const user = await createTelegramUser();
    await toggle(user, "wl:add:legacy-1");
    setSports(fakeSports({ top: { events: [topEvent(1, { id: "legacy-1", name: "Real name" })] } }).gateway);
    await toggle(user, "wl:add:futbol:legacy-1");
    expect(await items(user.id)).toMatchObject([{ eventId: "legacy-1", eventName: "Real name", sport: "futbol" }]);
  });

  it("lists saved events soonest first, each with a remove button, and removes them", async () => {
    setSports(fakeSports({ top: { events: [topEvent(3), topEvent(1)] } }).gateway);
    const user = await createTelegramUser();
    await toggle(user, "wl:add:futbol:e3");
    await toggle(user, "wl:add:futbol:e1");

    const list = makeCtx(user);
    await handleWatchlist(list.ctx);
    expect(list.sent.map((m) => m.text)).toEqual([
      "⭐ Tus partidos guardados",
      "• Game 1 — futbol\n🕖 lun 14 de dic, 21:00 CST",
      "• Game 3 — futbol\n🕖 mié 16 de dic, 21:00 CST",
    ]);
    expect(JSON.stringify(list.sent[1]!.options)).toContain("wl:rm:e1");

    const removed = await toggle(user, "wl:rm:e1");
    expect(removed.answers[0]).toEqual({ text: "Quitado de tu lista." });
    expect((await items(user.id)).map((r) => r.eventId)).toEqual(["e3"]);
  });

  it("removes only the user's own row", async () => {
    setSports(fakeSports({ top: { events: [topEvent(1)] } }).gateway);
    const a = await createTelegramUser();
    const b = await createTelegramUser();
    await toggle(a, "wl:add:futbol:e1");
    await toggle(b, "wl:add:futbol:e1");
    await toggle(a, "wl:rm:e1");
    expect(await items(a.id)).toHaveLength(0);
    expect(await items(b.id)).toHaveLength(1);
  });

  it("ignores malformed callback data", async () => {
    const user = await createTelegramUser();
    const c = await toggle(user, "wl:oops");
    expect(c.answers).toHaveLength(1);
    expect(await items(user.id)).toHaveLength(0);
  });
});

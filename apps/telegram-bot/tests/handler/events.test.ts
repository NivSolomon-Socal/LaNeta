import { afterEach, describe, expect, it } from "vitest";
import { handleHot, renderHotEventDetail } from "../../src/commands/hot";
import { renderEventDetail, renderSportPage } from "../../src/commands/sport";
import { handleEventDetail } from "../../src/callbacks/eventDetail";
import { handlePagination } from "../../src/callbacks/pagination";
import { prisma } from "@laneta/db";
import { setSports } from "../../src/lib/sports";
import { cleanupTestUsers, createTelegramUser, fakeSports, hotGame, makeCtx, topEvent } from "../helpers";

afterEach(async () => {
  setSports(undefined);
  await cleanupTestUsers();
});

const buttons = (options: Record<string, any> | undefined) => options?.reply_markup.inline_keyboard.flat() as Array<{ text: string; callback_data?: string; url?: string }>;

describe("/hot", () => {
  it("lists the top 5 hot games as buttons", async () => {
    setSports(fakeSports({ top: { hotGames: Array.from({ length: 8 }, (_, i) => hotGame(i)) } }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handleHot(ctx);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("Top 5");
    expect(buttons(sent[0]!.options).map((b) => b.callback_data)).toEqual(["ev:hot:e0", "ev:hot:e1", "ev:hot:e2", "ev:hot:e3", "ev:hot:e4"]);
  });

  it("says so when there are no hot games", async () => {
    setSports(fakeSports({ top: { hotGames: [] } }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handleHot(ctx);
    expect(sent[0]!.text).toContain("No hay partidos");
  });

  it("shows a hot game's card, with the user's tracking on the bet links", async () => {
    const { gateway, calls } = fakeSports({ top: { hotGames: [hotGame(1)] } });
    setSports(gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser({ clickId: "c", network: "n" }));
    await renderHotEventDetail(ctx, "e1");

    expect(sent[0]!.text).toContain("Game 1");
    expect(sent[0]!.text).toContain("2.10 (48%)");
    expect(sent[0]!.options).toMatchObject({ link_preview_options: { is_disabled: true } });
    const urls = buttons(sent[0]!.options).filter((b) => b.url).map((b) => new URL(b.url!));
    expect(urls.map((u) => u.host)).toEqual(["caliente.example", "winner.example"]);
    expect(urls.every((u) => u.searchParams.get("var2") === "c" && u.searchParams.get("var1") === "n")).toBe(true);
    expect(calls.some((c) => c.startsWith("markets"))).toBe(false);
  });

  it("asks for an event's odds when the hot list has none", async () => {
    const markets = { data: { event: { id: "e1", markets: hotGame(1, [1.5, 4, 6]).markets! } } };
    const { gateway, calls } = fakeSports({ top: { hotGames: [hotGame(1, null)] }, markets });
    setSports(gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await renderHotEventDetail(ctx, "e1");
    expect(calls).toContain("markets:e1");
    expect(sent[0]!.text).toContain("1.50 (67%)");
  });

  it("saves from a hot card through the hot scope, and offers to remove a saved game", async () => {
    setSports(fakeSports({ top: { hotGames: [hotGame(1)] } }).gateway);
    const user = await createTelegramUser();
    const first = makeCtx(user);
    await renderHotEventDetail(first.ctx, "e1");
    expect(buttons(first.sent[0]!.options).map((b) => b.callback_data).filter(Boolean)).toEqual(["wl:add:hot:e1"]);

    await prisma.telegramWatchlistItem.create({ data: { telegramUserId: user.id, eventId: "e1", sport: "futbol", eventName: "Game 1", startTime: new Date() } });
    const again = makeCtx(user);
    await renderHotEventDetail(again.ctx, "e1");
    expect(buttons(again.sent[0]!.options).map((b) => b.callback_data).filter(Boolean)).toEqual(["wl:rm:hot:e1"]);
  });

  it("answers 'no games' for a hot game that is gone", async () => {
    setSports(fakeSports({ top: { hotGames: [hotGame(1)] } }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await renderHotEventDetail(ctx, "gone");
    expect(sent[0]!.text).toContain("No hay partidos");
  });
});

describe("sport lists", () => {
  const sevenEvents = { events: Array.from({ length: 12 }, (_, i) => topEvent(i)) };

  it("paginates 12 events into 10 + 2, with navigation", async () => {
    setSports(fakeSports({ top: sevenEvents }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());

    await renderSportPage(ctx, "futbol", 1);
    let b = buttons(sent[0]!.options);
    expect(sent[0]!.text).toContain("Fútbol");
    expect(b.filter((x) => x.callback_data?.startsWith("ev:futbol:"))).toHaveLength(10);
    expect(b.slice(-2).map((x) => x.callback_data)).toEqual(["noop", "page:futbol:2"]);

    await renderSportPage(ctx, "futbol", 2);
    b = buttons(sent[1]!.options);
    expect(b.filter((x) => x.callback_data?.startsWith("ev:futbol:"))).toHaveLength(2);
    expect(b.slice(-2).map((x) => x.callback_data)).toEqual(["page:futbol:1", "noop"]);
  });

  it("clamps an out-of-range page", async () => {
    setSports(fakeSports({ top: sevenEvents }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await renderSportPage(ctx, "futbol", 99);
    expect(buttons(sent[0]!.options).some((x) => x.text === "2/2")).toBe(true);
  });

  it("has no navigation for a single page", async () => {
    setSports(fakeSports({ top: { events: [topEvent(1)] } }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await renderSportPage(ctx, "futbol", 1);
    expect(buttons(sent[0]!.options)).toHaveLength(1);
  });

  it("says there are no games for a sport without events", async () => {
    setSports(fakeSports({ top: sevenEvents }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await renderSportPage(ctx, "tennis", 1);
    expect(sent[0]!.text).toBe("No hay partidos próximos para Tenis.");
  });

  it("shows an event's card with its odds", async () => {
    const markets = { data: { event: { id: "e1", markets: hotGame(1, [1.8, 3.6, 4.5]).markets! } } };
    setSports(fakeSports({ top: { events: [topEvent(1)] }, markets }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser({ clickId: "c", network: "n" }));
    await renderEventDetail(ctx, "futbol", "e1");
    expect(sent[0]!.text).toContain("Game 1");
    expect(sent[0]!.text).toContain("1.80 (56%)");
  });

  it("shows dashes when the odds can't be read", async () => {
    setSports(fakeSports({ top: { events: [topEvent(1)] } }).gateway);
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await renderEventDetail(ctx, "futbol", "e1");
    expect(sent[0]!.text).toContain("Caliente   -  -  -");
  });
});

describe("callbacks", () => {
  it("routes ev:hot and ev:<sport> to the right card", async () => {
    setSports(fakeSports({ top: { events: [topEvent(1)], hotGames: [hotGame(2)] } }).gateway);
    const user = await createTelegramUser();
    const hot = makeCtx(user, { callbackQuery: { data: "ev:hot:e2" } });
    await handleEventDetail(hot.ctx);
    expect(hot.sent[0]!.text).toContain("Game 2");
    expect(hot.answers).toHaveLength(1);

    const sport = makeCtx(user, { callbackQuery: { data: "ev:futbol:e1" } });
    await handleEventDetail(sport.ctx);
    expect(sport.sent[0]!.text).toContain("Game 1");
  });

  it("ignores an unknown scope or malformed data", async () => {
    setSports(fakeSports().gateway);
    const user = await createTelegramUser();
    for (const data of ["ev:curling:e1", "ev:", "other"]) {
      const c = makeCtx(user, { callbackQuery: { data } });
      await handleEventDetail(c.ctx);
      expect(c.sent).toHaveLength(0);
      expect(c.answers).toHaveLength(1);
    }
  });

  it("pagination shows the requested page and ignores unknown sports", async () => {
    setSports(fakeSports({ top: { events: Array.from({ length: 12 }, (_, i) => topEvent(i)) } }).gateway);
    const user = await createTelegramUser();
    const page = makeCtx(user, { callbackQuery: { data: "page:futbol:2" } });
    await handlePagination(page.ctx);
    expect(buttons(page.sent[0]!.options).some((x) => x.text === "2/2")).toBe(true);

    const bad = makeCtx(user, { callbackQuery: { data: "page:curling:2" } });
    await handlePagination(bad.ctx);
    expect(bad.sent).toHaveLength(0);
    expect(bad.answers).toHaveLength(1);
  });
});

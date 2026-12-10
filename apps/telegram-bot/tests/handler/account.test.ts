import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@laneta/db";
import { handlePrivacyDelete } from "../../src/callbacks/privacyDelete";
import { handleHelp } from "../../src/commands/help";
import { handleMenu } from "../../src/commands/menu";
import { handlePrivacy } from "../../src/commands/privacy";
import { handleSettings } from "../../src/commands/settings";
import { handleStop } from "../../src/commands/stop";
import { cleanupTestUsers, createTelegramUser, makeCtx } from "../helpers";

afterEach(cleanupTestUsers);

describe("account commands", () => {
  it("/help lists the commands", async () => {
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handleHelp(ctx);
    expect(sent[0]!.text).toContain("/hot");
    expect(sent[0]!.text).toContain("/watchlist");
  });

  it("/settings shows the language and the commands", async () => {
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handleSettings(ctx);
    expect(sent[0]!.text).toContain("Idioma: Español");
  });

  it("/menu shows the persistent keyboard", async () => {
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handleMenu(ctx);
    expect(JSON.stringify(sent[0]!.options)).toContain("⭐ Guardados");
  });

  it("/stop marks the user as blocked", async () => {
    const user = await createTelegramUser();
    const { ctx, sent } = makeCtx(user);
    await handleStop(ctx);
    expect(sent[0]!.text).toContain("no te molestaré más");
    expect((await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } })).isBlocked).toBe(true);
  });

  it("/privacy offers to delete the data", async () => {
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await handlePrivacy(ctx);
    expect(JSON.stringify(sent[0]!.options)).toContain("pr:delete");
  });

  it("deleting the data removes the user and their watchlist, and keeps their clicks without the link", async () => {
    const user = await createTelegramUser();
    await prisma.telegramWatchlistItem.create({
      data: { telegramUserId: user.id, eventId: "e1", sport: "futbol", eventName: "G", startTime: new Date() },
    });
    const click = await prisma.botClick.create({
      data: { telegramUserId: user.id, eventId: "e1", sport: "futbol", provider: "caliente", url: "https://caliente.example" },
    });

    const { ctx, sent, answers } = makeCtx(user);
    await handlePrivacyDelete(ctx);

    expect(sent[0]!.text).toContain("Datos borrados");
    expect(answers).toHaveLength(1);
    expect(await prisma.telegramUser.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await prisma.telegramWatchlistItem.count({ where: { telegramUserId: user.id } })).toBe(0);
    expect(await prisma.botClick.findUniqueOrThrow({ where: { id: click.id } })).toMatchObject({ telegramUserId: null });
    await prisma.botClick.delete({ where: { id: click.id } });
  });
});

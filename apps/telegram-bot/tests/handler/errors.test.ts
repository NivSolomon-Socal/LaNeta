import { afterEach, describe, expect, it } from "vitest";
import { GrammyError } from "grammy";
import { prisma } from "@laneta/db";
import { onBotError } from "../../src/middleware/error";
import { cleanupTestUsers, createTelegramUser, makeCtx } from "../helpers";

afterEach(cleanupTestUsers);

describe("onBotError", () => {
  it("marks a user who blocked the bot, and stays quiet", async () => {
    const user = await createTelegramUser();
    const { ctx, sent } = makeCtx(user);
    const error = new GrammyError("x", { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, "sendMessage", {});
    await onBotError({ ctx, error } as never);
    expect(sent).toHaveLength(0);
    expect((await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } })).isBlocked).toBe(true);
  });

  it("tells the user something went wrong for any other error", async () => {
    const { ctx, sent } = makeCtx(await createTelegramUser());
    await onBotError({ ctx, error: new Error("boom") } as never);
    expect(sent[0]!.text).toBe("Algo salió mal. Inténtalo en un momento.");
  });

  it("does not throw when the error reply can't be sent", async () => {
    const { ctx } = makeCtx(await createTelegramUser(), {
      reply: async () => {
        throw new Error("chat gone");
      },
    });
    await expect(onBotError({ ctx, error: new Error("boom") } as never)).resolves.toBeUndefined();
  });
});

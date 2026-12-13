import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@laneta/db";
import { handleStart } from "../../src/commands/start";
import { cleanupTestUsers, createTelegramUser, makeCtx } from "../helpers";

afterEach(async () => {
  vi.unstubAllGlobals();
  await cleanupTestUsers();
});

const fallback = (ok: boolean) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ok
        ? new Response('window.location.replace("https://caliente.example/?var1=nw&var2=cid")')
        : new Response("down", { status: 500 }),
    ),
  );

describe("/start", () => {
  beforeEach(() => fallback(true));

  it("greets with the persistent keyboard and gives a new user a clickId, network and area", async () => {
    const user = await createTelegramUser();
    const { ctx, sent } = makeCtx(user, { match: "" });
    await handleStart(ctx);

    expect(sent[0]!.text).toContain("Bienvenido");
    expect(JSON.stringify(sent[0]!.options)).toContain("⚽ Fútbol");
    const fresh = await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } });
    expect(fresh).toMatchObject({ clickId: "cid", network: "nw", area: "tg" });
  });

  it("takes the area from a channel deep link", async () => {
    const user = await createTelegramUser();
    await handleStart(makeCtx(user, { match: "c_AbCdEfGh" }).ctx);
    expect((await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } })).area).toBe("tg:AbCdEfGh");
  });

  it("keeps a user's existing area, clickId and network (and asks for no new click)", async () => {
    const user = await createTelegramUser({ area: "tg:old", clickId: "mine", network: "my-net" });
    const { ctx } = makeCtx(user, { match: "c_AbCdEfGh" });
    await handleStart(ctx);
    expect(fetch).not.toHaveBeenCalled();
    expect(await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      area: "tg:old",
      clickId: "mine",
      network: "my-net",
    });
  });

  it("brings back a user who sent /stop", async () => {
    const user = await createTelegramUser();
    await prisma.telegramUser.update({ where: { id: user.id }, data: { isBlocked: true } });
    const blocked = await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } });
    await handleStart(makeCtx(blocked, { match: "" }).ctx);
    expect((await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } })).isBlocked).toBe(false);
  });

  it("still greets, and sets the area, when the click fallback fails", async () => {
    fallback(false);
    const user = await createTelegramUser();
    const { ctx, sent } = makeCtx(user, { match: "" });
    await handleStart(ctx);
    expect(sent[0]!.text).toContain("Bienvenido");
    expect(await prisma.telegramUser.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ clickId: null, network: null, area: "tg" });
  });
});

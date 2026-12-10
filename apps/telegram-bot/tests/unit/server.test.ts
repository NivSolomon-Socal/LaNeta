import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Bot } from "grammy";
import { createBotServer } from "../../src/server";

/** A bot that doesn't ask Telegram who it is (getMe), as one that was started would know. */
function testBot() {
  const bot = new Bot("123:test");
  bot.botInfo = { id: 123, is_bot: true, first_name: "Bot", username: "bot" } as never;
  return bot as never;
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => server.listen(0, () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
}

describe("webhook mode", () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    server = createBotServer(testBot(), "webhook");
    url = await listen(server);
  });
  afterAll(() => void server.close());

  it("answers 404 to a wrong path secret", async () => {
    const r = await fetch(`${url}/telegram/webhook/wrong`, { method: "POST", body: "{}" });
    expect(r.status).toBe(404);
  });

  it("rejects the right path without Telegram's header secret", async () => {
    const r = await fetch(`${url}/telegram/webhook/${process.env.TELEGRAM_WEBHOOK_PATH_SECRET}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(r.status).toBe(401);
  });

  it("answers 404 to anything else", async () => {
    expect((await fetch(`${url}/`)).status).toBe(404);
    expect((await fetch(`${url}/telegram/webhook/${process.env.TELEGRAM_WEBHOOK_PATH_SECRET}`)).status).toBe(404);
  });

  it("reports health: Postgres up, Redis as configured", async () => {
    const r = await fetch(`${url}/healthz`);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
  });
});

describe("long-poll mode", () => {
  it("has no webhook route", async () => {
    const server = createBotServer(testBot(), "longpoll");
    const url = await listen(server);
    try {
      const r = await fetch(`${url}/telegram/webhook/${process.env.TELEGRAM_WEBHOOK_PATH_SECRET}`, { method: "POST", body: "{}" });
      expect(r.status).toBe(404);
    } finally {
      server.close();
    }
  });
});

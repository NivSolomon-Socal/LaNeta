import { afterEach, describe, expect, it } from "vitest";
import type { Update } from "grammy/types";
import { prisma } from "@laneta/db";
import { buildBot } from "../../src/bot";
import { setSports } from "../../src/lib/sports";
import { cleanupTestUsers, fakeSports, hotGame } from "../helpers";

afterEach(async () => {
  setSports(undefined);
  await prisma.telegramUser.deleteMany({ where: { telegramId: 900_000_777n } });
  await cleanupTestUsers();
});

/** The full bot (middleware and routing) with Telegram's API replaced by a recorder. */
function botWithRecorder() {
  const bot = buildBot("123:test");
  bot.botInfo = { id: 123, is_bot: true, first_name: "Bot", username: "bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as never;
  const calls: Array<{ method: string; payload: any }> = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: { message_id: calls.length, date: 0, chat: { id: 900_000_777, type: "private" } } } as never;
  });
  /** Like bot.start() and the webhook: a handler's error goes to the bot's error handler. */
  const handle = async (update: Update) => {
    try {
      await bot.handleUpdate(update);
    } catch (e) {
      await bot.errorHandler(e as never);
    }
  };
  return { bot, calls, handle };
}

let updateId = 1;
const message = (text: string): Update => ({
  update_id: updateId++,
  message: {
    message_id: updateId,
    date: 0,
    chat: { id: 900_000_777, type: "private", first_name: "E2E" },
    from: { id: 900_000_777, is_bot: false, first_name: "E2E", language_code: "es" },
    text,
    entities: text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] : undefined,
  },
});
const press = (data: string): Update => ({
  update_id: updateId++,
  callback_query: {
    id: String(updateId),
    chat_instance: "x",
    from: { id: 900_000_777, is_bot: false, first_name: "E2E", language_code: "es" },
    data,
    message: { message_id: 1, date: 0, chat: { id: 900_000_777, type: "private", first_name: "E2E" } },
  },
});

describe("the bot", () => {
  it("/start creates the user and welcomes them", async () => {
    const { calls, handle } = botWithRecorder();
    await handle(message("/start"));
    const send = calls.find((c) => c.method === "sendMessage")!;
    expect(send.payload.text).toContain("Bienvenido");
    const user = await prisma.telegramUser.findUniqueOrThrow({ where: { telegramId: 900_000_777n } });
    expect(user.area).toBe("tg");
  });

  it("Spanish and English aliases and keyboard taps reach the same sport list", async () => {
    setSports(fakeSports({ top: { events: [] } }).gateway);
    const { calls, handle } = botWithRecorder();
    for (const text of ["/futbol", "/basquet", "/basketball", "/beisbol", "/baseball", "⚽ Fútbol"]) await handle(message(text));
    const texts = calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text);
    expect(texts).toEqual([
      "No hay partidos próximos para Fútbol.",
      "No hay partidos próximos para Básquet.",
      "No hay partidos próximos para Básquet.",
      "No hay partidos próximos para Béisbol.",
      "No hay partidos próximos para Béisbol.",
      "No hay partidos próximos para Fútbol.",
    ]);
  });

  it("/hot then a tap on a game shows its card; plain text gets the hint", async () => {
    setSports(fakeSports({ top: { hotGames: [hotGame(1)] } }).gateway);
    const { calls, handle } = botWithRecorder();
    await handle(message("/hot"));
    await handle(press("ev:hot:e1"));
    await handle(message("hola"));
    const sent = calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text as string);
    expect(sent[0]).toContain("Top 5");
    expect(sent[1]).toContain("Game 1");
    expect(sent[2]).toBe("Usa los botones o /help.");
    expect(calls.some((c) => c.method === "answerCallbackQuery")).toBe(true);
  });

  it("an API failure is answered with the generic error, not a crash", async () => {
    setSports(fakeSports({ fail: true }).gateway);
    const { calls, handle } = botWithRecorder();
    await handle(message("/futbol"));
    expect(calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text)).toEqual(["Algo salió mal. Inténtalo en un momento."]);
  });

  it("/hot with the API down says there are no games (after retrying without the AI ranking)", async () => {
    const { gateway, calls: apiCalls } = fakeSports({ fail: true });
    setSports(gateway);
    const { calls, handle } = botWithRecorder();
    await handle(message("/hot"));
    expect(calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text)).toEqual(["No hay partidos disponibles ahora. Intenta de nuevo en un rato."]);
    expect(apiCalls).toEqual(["top:7:true:true", "top:7:true:false"]);
  });
});

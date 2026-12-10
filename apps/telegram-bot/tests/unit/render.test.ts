import { describe, expect, it } from "vitest";
import { isWinnerBestForEvent } from "../../src/lib/competitor-odds";
import { renderEventCard, type EventInput } from "../../src/services/render";

const sample: EventInput = {
  id: "evt-1",
  sport: "futbol",
  name: "América vs Chivas",
  startTime: "2026-12-14T03:00:00Z",
  league: "Liga MX",
  home: 2.1,
  draw: 3.4,
  away: 3.2,
};
const ctx = {
  clickId: "c",
  network: "n",
  calienteBase: "https://caliente.example/event/123",
  winnerBase: "https://winner.example/event/123",
  now: new Date("2026-12-10T15:00:00Z"),
  ageSeconds: 120,
};

describe("renderEventCard", () => {
  it("renders the title, Mexico City time, odds with probability and the age", () => {
    const { text } = renderEventCard(sample, ctx);
    expect(text).toContain("⚽ América vs Chivas");
    expect(text).toContain("dom 13 dic");
    expect(text).toContain("21:00 CST");
    expect(text).toContain("Liga MX");
    expect(text).toContain("2.10 (48%)");
    expect(text).toContain("hace 2 min");
  });

  it("puts affiliate links with the user's tracking on both bet buttons", () => {
    const rows = renderEventCard(sample, ctx).keyboard.inline_keyboard;
    const [caliente, winner] = rows[0]!;
    expect(caliente).toMatchObject({ text: "🎯 Apostar Caliente" });
    expect(winner).toMatchObject({ text: "🎯 Apostar Winner" });
    for (const button of [caliente, winner]) {
      const url = new URL((button as { url: string }).url);
      expect(url.searchParams.get("var1")).toBe("n");
      expect(url.searchParams.get("var2")).toBe("c");
    }
  });

  it("the save button carries the sport and event for the watchlist", () => {
    const save = renderEventCard(sample, ctx).keyboard.inline_keyboard[1]![0];
    expect(save).toMatchObject({ text: "⭐ Guardar", callback_data: "wl:add:futbol:evt-1" });
    const saved = renderEventCard(sample, { ...ctx, isSaved: true }).keyboard.inline_keyboard[1]![0];
    expect(saved).toMatchObject({ text: "⭐ Quitar", callback_data: "wl:rm:futbol:evt-1" });
  });

  it("shows dashes for missing odds and no draw for a 2-way market", () => {
    const { text } = renderEventCard({ ...sample, draw: null, away: null }, ctx);
    expect(text).toContain("Caliente   2.10 (48%)  -  -");
  });

  it("lists Winner first with the badge when Winner is best", () => {
    const id = Array.from({ length: 200 }, (_, i) => `evt-${i}`).find((e) => isWinnerBestForEvent(e, "futbol"))!;
    const lines = renderEventCard({ ...sample, id }, ctx).text.split("\n");
    expect(lines[3]).toMatch(/^Winner .*🏆 mejor cuota$/);
    expect(lines[4]).toMatch(/^Caliente/);
  });

  it("lists Caliente first, without the badge, otherwise", () => {
    const id = Array.from({ length: 200 }, (_, i) => `evt-${i}`).find((e) => !isWinnerBestForEvent(e, "futbol"))!;
    const { text } = renderEventCard({ ...sample, id }, ctx);
    expect(text.split("\n")[3]).toMatch(/^Caliente/);
    expect(text).not.toContain("mejor cuota");
  });
});

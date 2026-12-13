import { describe, expect, it } from "vitest";
import { daysUntil, selectNewHotGames, type HotGame } from "./select";

const now = new Date("2026-12-09T21:00:00Z");
const game = (id: string, start: string, score = 50): HotGame => ({ id, name: `Game ${id}`, start_time: start, excitement_score: score });

describe("daysUntil", () => {
  it("counts UTC calendar days, not 24-hour periods (laneta-server getDaysUntilEvent)", () => {
    expect(daysUntil("2026-12-09T23:59:00Z", now)).toBe(0);
    expect(daysUntil("2026-12-10T00:01:00Z", now)).toBe(1);
    expect(daysUntil("2026-12-12T00:00:00Z", now)).toBe(3);
    expect(daysUntil("2026-12-08T12:00:00Z", now)).toBe(-1);
    expect(daysUntil("not a date", now)).toBeNaN();
  });
});

describe("selectNewHotGames", () => {
  it("keeps games 3 to 7 calendar days out, both ends included", () => {
    const games = [
      game("d2", "2026-12-11T23:00:00Z"),
      game("d3", "2026-12-12T00:30:00Z"),
      game("d7", "2026-12-16T23:00:00Z"),
      game("d8", "2026-12-17T01:00:00Z"),
      game("started", "2026-12-09T18:00:00Z"),
      game("bad", "soon"),
    ];
    expect(selectNewHotGames(games, new Set(), { now }).map((g) => g.id).sort()).toEqual(["d3", "d7"]);
  });

  it("skips games already alerted, duplicates, and games without an id or name", () => {
    const games = [game("a", "2026-12-13T20:00:00Z"), game("a", "2026-12-13T20:00:00Z"), game("b", "2026-12-13T20:00:00Z"), { ...game("", "2026-12-13T20:00:00Z") }, { ...game("c", "2026-12-13T20:00:00Z"), name: "" }];
    expect(selectNewHotGames(games, new Set(["b"]), { now }).map((g) => g.id)).toEqual(["a"]);
  });

  it("returns the 10 highest excitement scores first (laneta-server newSelectionsPerRun)", () => {
    const games = Array.from({ length: 14 }, (_, i) => game(`g${i}`, "2026-12-14T20:00:00Z", i * 5));
    const picked = selectNewHotGames(games, new Set(), { now });
    expect(picked).toHaveLength(10);
    expect(picked[0]?.id).toBe("g13");
    expect(picked.at(-1)?.id).toBe("g4");
  });

  it("treats a missing score as 0", () => {
    const games = [{ ...game("none", "2026-12-14T20:00:00Z"), excitement_score: null }, game("some", "2026-12-14T20:00:00Z", 1)];
    expect(selectNewHotGames(games, new Set(), { now }).map((g) => g.id)).toEqual(["some", "none"]);
  });
});

import { describe, expect, it } from "vitest";
import { normalizeEvent, normalizeEvents, pickOdds, toBotSport } from "../../src/services/normalizeEvent";
import { hotGame, topEvent } from "../helpers";

describe("toBotSport", () => {
  it("maps the API's sports and the old vendor codes", () => {
    expect(toBotSport("football")).toBe("futbol");
    expect(toBotSport("american_football")).toBe("americano");
    expect(toBotSport("boxing")).toBe("box");
    expect(toBotSport("BASK")).toBe("basketball");
    expect(toBotSport("baseball")).toBe("baseball");
  });
  it("defaults to futbol when missing and keeps an unknown sport", () => {
    expect(toBotSport(undefined)).toBe("futbol");
    expect(toBotSport("curling")).toBe("curling");
  });
});

describe("pickOdds", () => {
  it("reads home / draw / away from the match result", () => {
    expect(pickOdds(hotGame(1, [2.1, 3.4, 3.2]).markets)).toEqual({ home: 2.1, draw: 3.4, away: 3.2 });
  });
  it("has no draw in a 2-way market", () => {
    const markets = [{ type: "match_result", selections: [{ name: "A", odds: 1.5 }, { name: "B", odds: 2.6 }] }];
    expect(pickOdds(markets)).toEqual({ home: 1.5, draw: null, away: 2.6 });
  });
  it("finds the draw wherever it is, and ignores other markets", () => {
    const markets = [
      { type: "other", selections: [{ name: "Over 2.5", odds: 1.9 }] },
      { type: "match_result", selections: [{ name: "A", odds: 2 }, { name: "B", odds: 3 }, { name: "Empate", odds: 3.3 }] },
    ];
    expect(pickOdds(markets)).toEqual({ home: 2, draw: 3.3, away: 3 });
  });
  it("is empty without a match result or with invalid prices", () => {
    expect(pickOdds(undefined)).toEqual({ home: null, draw: null, away: null });
    expect(pickOdds([{ type: "other", selections: [] }])).toEqual({ home: null, draw: null, away: null });
    expect(pickOdds([{ type: "match_result", selections: [{ name: "A", odds: 0 }, { name: "B", odds: Number.NaN }] }])).toEqual({
      home: null,
      draw: null,
      away: null,
    });
  });
});

describe("normalizeEvent", () => {
  it("maps an event, with its odds when it is a hot game", () => {
    expect(normalizeEvent(hotGame(1))).toEqual({
      id: "e1",
      sport: "futbol",
      name: "Game 1",
      startTime: "2026-12-15T03:00:00Z",
      league: "Liga MX",
      home: 2.1,
      draw: 3.4,
      away: 3.2,
    });
    expect(normalizeEvent(topEvent(2))).toMatchObject({ id: "e2", home: null, draw: null, away: null });
  });
  it("drops events without an id, without a start time or with an invalid one", () => {
    expect(normalizeEvent(null)).toBeNull();
    expect(normalizeEvent(topEvent(1, { id: "" }))).toBeNull();
    expect(normalizeEvent(topEvent(1, { start_time: "" }))).toBeNull();
    expect(normalizeEvent(topEvent(1, { start_time: "not a date" }))).toBeNull();
    expect(normalizeEvents([topEvent(1), topEvent(2, { start_time: "nope" })])).toHaveLength(1);
  });
});

import { describe, expect, it } from "vitest";
import { generateCompetitorOdds, getWinnerOdds, getWinnerOddsIfBest, isWinnerBestForEvent } from "../../src/lib/competitor-odds";

describe("competitor odds", () => {
  it("is deterministic per event", () => {
    expect(getWinnerOdds("evt-1", "futbol", 2.1, 3.4, 3.2)).toEqual(getWinnerOdds("evt-1", "futbol", 2.1, 3.4, 3.2));
  });

  it("makes Winner best for about 1 in 5 events", () => {
    const best = Array.from({ length: 1000 }, (_, i) => isWinnerBestForEvent(`evt-${i}`, "futbol")).filter(Boolean).length;
    expect(best).toBeGreaterThan(120);
    expect(best).toBeLessThan(280);
  });

  it("boosts odds by 3-5% and shaves them by 2-5%", () => {
    const boosted = generateCompetitorOdds(2, 4, 5, true, 7);
    expect(boosted.home).toBeGreaterThanOrEqual(2.06);
    expect(boosted.home).toBeLessThanOrEqual(2.1);
    const shaved = generateCompetitorOdds(2, 4, 5, false, 7);
    expect(shaved.home).toBeGreaterThanOrEqual(1.9);
    expect(shaved.home).toBeLessThanOrEqual(1.96);
  });

  it("keeps a missing price missing", () => {
    expect(generateCompetitorOdds(null, null, 2, true, 1)).toMatchObject({ home: null, draw: null });
  });

  it("getWinnerOddsIfBest answers only for the events where Winner is best", () => {
    const ids = Array.from({ length: 50 }, (_, i) => `evt-${i}`);
    for (const id of ids) {
      const odds = getWinnerOddsIfBest(id, "futbol", 2, 3, 4);
      expect(odds === null).toBe(!isWinnerBestForEvent(id, "futbol"));
      expect(getWinnerOdds(id, "futbol", 2, 3, 4).isBest).toBe(isWinnerBestForEvent(id, "futbol"));
    }
  });
});

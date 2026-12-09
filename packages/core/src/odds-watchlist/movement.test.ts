import { describe, expect, it } from "vitest";
import { detectMovement, ODDS_CHANGE_THRESHOLD, type WatchedSelection } from "./movement";

const watched = (over: Partial<WatchedSelection> = {}): WatchedSelection => ({ eventId: "e1", eventName: "América v Chivas", selectionName: "Home", targetOdds: null, ...over });
const at = (price: string, name = "Home") => [{ name, dec_prc: price }];

describe("detectMovement", () => {
  it("is laneta-server's 0.15 threshold", () => {
    expect(ODDS_CHANGE_THRESHOLD).toBe(0.15);
  });

  it("a rise of 0.30 alerts, with the numbers and the Spanish reason", () => {
    const found = detectMovement(watched(), at("2.10"), at("2.40"))!;
    expect(found.reason).toBe("subieron de 2.10 a 2.40 (+14.3%)");
    expect(found.movement).toEqual({
      eventId: "e1",
      selectionName: "Home",
      eventName: "América v Chivas",
      previousOdds: 2.1,
      currentOdds: 2.4,
      change: 0.3,
      changePercent: 14.3,
      targetOdds: null,
      targetHit: false,
    });
  });

  it("a fall alerts with a negative percent", () => {
    const found = detectMovement(watched(), at("2.40"), at("2.00"))!;
    expect(found.reason).toBe("bajaron de 2.40 a 2.00 (-16.7%)");
    expect(found.movement).toMatchObject({ change: -0.4, changePercent: -16.7, targetHit: false });
  });

  it("moves under the threshold, and unchanged prices, don't alert", () => {
    expect(detectMovement(watched(), at("2.10"), at("2.24"))).toBeNull();
    expect(detectMovement(watched(), at("2.10"), at("1.96"))).toBeNull();
    expect(detectMovement(watched(), at("2.10"), at("2.10"))).toBeNull();
  });

  it("a move just over the threshold alerts", () => {
    expect(detectMovement(watched(), at("2.00"), at("2.16"))).not.toBeNull();
    expect(detectMovement(watched(), at("2.00"), at("1.84"))).not.toBeNull();
  });

  describe("target odds", () => {
    it("crossing the target downwards alerts even for a small move, and the target reason wins", () => {
      const found = detectMovement(watched({ targetOdds: 2 }), at("2.05"), at("1.98"))!;
      expect(found.reason).toBe("alcanzaron tu objetivo de 2.00 (ahora 1.98)");
      expect(found.movement).toMatchObject({ targetHit: true, targetOdds: 2, change: -0.07 });
    });

    it("crossing upwards, or landing exactly on the target, counts", () => {
      expect(detectMovement(watched({ targetOdds: 3 }), at("2.95"), at("3.05"))!.movement.targetHit).toBe(true);
      expect(detectMovement(watched({ targetOdds: 3 }), at("3.2"), at("3.0"))!.movement.targetHit).toBe(true);
      expect(detectMovement(watched({ targetOdds: 3 }), at("2.9"), at("3.0"))!.movement.targetHit).toBe(true);
    });

    it("a big move that doesn't cross the target is a normal alert, not a target hit", () => {
      const found = detectMovement(watched({ targetOdds: 1.5 }), at("2.50"), at("2.80"))!;
      expect(found.movement.targetHit).toBe(false);
      expect(found.reason).toContain("subieron");
    });

    it("already past the target and moving further doesn't hit it again", () => {
      expect(detectMovement(watched({ targetOdds: 2 }), at("1.9"), at("1.85"))).toBeNull();
    });

    it("a target and a big move together report the target", () => {
      expect(detectMovement(watched({ targetOdds: 2 }), at("2.50"), at("1.80"))!.reason).toContain("objetivo");
    });
  });

  describe("nothing to compare", () => {
    it("the selection is missing from either snapshot", () => {
      expect(detectMovement(watched(), at("2", "Away"), at("2.5"))).toBeNull();
      expect(detectMovement(watched(), at("2"), at("2.5", "Away"))).toBeNull();
      expect(detectMovement(watched(), [], at("2.5"))).toBeNull();
    });

    it.each([["0"], ["abc"], [""], ["Infinity"]])("a price of %j in either snapshot", (bad) => {
      expect(detectMovement(watched(), at(bad), at("2.5"))).toBeNull();
      expect(detectMovement(watched(), at("2.5"), at(bad))).toBeNull();
    });
  });

  it("matches the selection by its exact name", () => {
    expect(detectMovement(watched({ selectionName: "Over 2.5" }), at("1.8", "Over 2.5"), at("2.2", "Over 2.5"))).not.toBeNull();
    expect(detectMovement(watched({ selectionName: "over 2.5" }), at("1.8", "Over 2.5"), at("2.2", "Over 2.5"))).toBeNull();
  });
});

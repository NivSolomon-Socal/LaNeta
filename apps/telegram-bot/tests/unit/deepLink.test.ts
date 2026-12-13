import { describe, expect, it } from "vitest";
import { derivedAreaFromDeepLink, parseDeepLink } from "../../src/services/deepLink";

describe("parseDeepLink", () => {
  it("event", () => expect(parseDeepLink("e_futbol_evt-1")).toEqual({ kind: "event", sport: "futbol", eventId: "evt-1" }));
  it("channel", () => expect(parseDeepLink("c_AbCdEfGh")).toEqual({ kind: "channel", channelShortId: "AbCdEfGh" }));
  it("channelPost", () =>
    expect(parseDeepLink("cp_AbCdEfGh_p1")).toEqual({ kind: "channelPost", channelShortId: "AbCdEfGh", postId: "p1" }));
  it("malformed → none", () => expect(parseDeepLink("garbage").kind).toBe("none"));
  it("too-short channel id → none", () => expect(parseDeepLink("c_abc").kind).toBe("none"));
  it("undefined and empty → none", () => {
    expect(parseDeepLink(undefined).kind).toBe("none");
    expect(parseDeepLink("").kind).toBe("none");
  });
  it("area: DM default and channel", () => {
    expect(derivedAreaFromDeepLink({ kind: "none" })).toBe("tg");
    expect(derivedAreaFromDeepLink({ kind: "event", sport: "futbol", eventId: "1" })).toBe("tg");
    expect(derivedAreaFromDeepLink({ kind: "channel", channelShortId: "X" })).toBe("tg:X");
    expect(derivedAreaFromDeepLink({ kind: "channelPost", channelShortId: "X", postId: "p" })).toBe("tg:X");
  });
});

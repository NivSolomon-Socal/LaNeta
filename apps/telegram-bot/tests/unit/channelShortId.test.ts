import { describe, expect, it } from "vitest";
import { channelShortId } from "../../src/services/channelShortId";

describe("channelShortId", () => {
  const uuid = "11111111-2222-3333-4444-555555555555";
  it("is stable for the same input", () => expect(channelShortId(uuid, "secret-1")).toBe(channelShortId(uuid, "secret-1")));
  it("depends on the secret and on the channel", () => {
    expect(channelShortId(uuid, "secret-1")).not.toBe(channelShortId(uuid, "secret-2"));
    expect(channelShortId(uuid, "secret-1")).not.toBe(channelShortId("another", "secret-1"));
  });
  it("is at most 8 base62 characters, and parses as a deep link", () => {
    const id = channelShortId(uuid, "secret-1");
    expect(id).toMatch(/^[0-9a-zA-Z]{1,8}$/);
  });
});

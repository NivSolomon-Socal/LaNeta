import { describe, expect, it } from "vitest";
import { buildSocketAuth } from "./socket-auth";

const run = (auth: ReturnType<typeof buildSocketAuth>) =>
  new Promise<{ token?: string; clerkId: string }>(res => auth(res));

describe("buildSocketAuth", () => {
  it("fetches a fresh token on every attempt", async () => {
    let n = 0;
    const auth = buildSocketAuth(async () => `t${++n}`, "u1");
    expect(await run(auth)).toEqual({ token: "t1", clerkId: "u1" });
    expect(await run(auth)).toEqual({ token: "t2", clerkId: "u1" });
  });

  it("omits the token when unavailable or getToken fails", async () => {
    expect(await run(buildSocketAuth(async () => null, "u1"))).toEqual({ token: undefined, clerkId: "u1" });
    expect(await run(buildSocketAuth(async () => { throw new Error("x") }, "u1"))).toEqual({ clerkId: "u1" });
  });
});

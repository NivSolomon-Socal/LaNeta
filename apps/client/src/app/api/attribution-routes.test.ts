import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { REF_COOKIE, serializeRef } from "@/lib/attribution";

const clerk = vi.hoisted(() => ({ createdAt: null as number | null, fails: false }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ getToken: async () => null }),
  currentUser: async () => {
    if (clerk.fails) throw new Error("clerk down");
    return clerk.createdAt === null ? null : { createdAt: clerk.createdAt };
  },
}));

import { POST as applyReferral } from "./rewards/apply-referral/route";
import { PATCH as saveTracking } from "./user/tracking/route";

const ORIGIN = "https://app.laneta.mx";
const fetchMock = vi.fn();

function request(path: string, method: string, cookies: Record<string, string>, body?: unknown) {
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers: { Authorization: "Bearer tok" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const [k, v] of Object.entries(cookies)) req.cookies.set(k, v);
  return req;
}
const apiAnswer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const refCleared = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith(`${REF_COOKIE}=;`) && c.includes("Max-Age=0"));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  clerk.createdAt = null;
  clerk.fails = false;
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("POST /api/rewards/apply-referral (client route)", () => {
  const SAVED = Date.now() - 60_000;
  const withRef = () => ({ [REF_COOKIE]: serializeRef("INV1", SAVED) });

  it("sends the cookie's code for an account created after it was saved, and clears it once accepted", async () => {
    clerk.createdAt = SAVED + 30_000;
    apiAnswer(200, { success: true });
    const res = await applyReferral(request("/api/rewards/apply-referral", "POST", withRef(), { code: "EVIL" }));
    expect(res.status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ code: "INV1" }); // the browser's body is ignored
    expect(refCleared(res)).toBe(true);
  });

  it("clears it when the API refuses the code", async () => {
    clerk.createdAt = SAVED + 30_000;
    apiAnswer(400, { success: false, error: "Invalid code" });
    const res = await applyReferral(request("/api/rewards/apply-referral", "POST", withRef()));
    expect(res.status).toBe(400);
    expect(refCleared(res)).toBe(true);
  });

  it("keeps it when the API route is missing (404)", async () => {
    clerk.createdAt = SAVED + 30_000;
    apiAnswer(404, { success: false });
    const res = await applyReferral(request("/api/rewards/apply-referral", "POST", withRef()));
    expect(res.status).toBe(404);
    expect(refCleared(res)).toBe(false);
  });

  it("drops it without calling the API for an account older than the code", async () => {
    clerk.createdAt = SAVED - 24 * 3_600_000;
    const res = await applyReferral(request("/api/rewards/apply-referral", "POST", withRef()));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refCleared(res)).toBe(true);
  });

  it("keeps it when Clerk can't say when the account was made", async () => {
    clerk.fails = true;
    const res = await applyReferral(request("/api/rewards/apply-referral", "POST", withRef()));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refCleared(res)).toBe(false);
  });

  it("does nothing without a saved code", async () => {
    const res = await applyReferral(request("/api/rewards/apply-referral", "POST", {}));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("PATCH /api/user/tracking (client route)", () => {
  it("sends the cookies' affiliate set, not the browser's body", async () => {
    apiAnswer(200, { success: true });
    const res = await saveTracking(
      request("/api/user/tracking", "PATCH", { laneta_var1: "fb", laneta_var2: "c7", laneta_area: "mx" }, { network: "EVIL" }),
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ network: "fb", clickId: "c7", area: "mx" });
    expect(res.headers.getSetCookie()).toEqual([]); // kept for outbound links
  });

  it("calls nothing without cookies", async () => {
    const res = await saveTracking(request("/api/user/tracking", "PATCH", {}));
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from "vitest";
import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from "./route";

describe("unknown /api routes", () => {
  it.each([
    ["GET", GET],
    ["POST", POST],
    ["PUT", PUT],
    ["PATCH", PATCH],
    ["DELETE", DELETE],
    ["HEAD", HEAD],
    ["OPTIONS", OPTIONS],
  ])("%s answers a JSON 404 without echoing the URL", async (_method, handler) => {
    const res = handler();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "Route not found" });
  });
});

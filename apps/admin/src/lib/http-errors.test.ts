import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it } from "vitest";
import { errorStatus, isAccessDenied, isForbidden } from "./http-errors";
import { FeatureDisabledError } from "./features";

const withStatus = (status: number) =>
  new AxiosError("failed", undefined, undefined, undefined, {
    status,
    statusText: "",
    data: {},
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe("http errors", () => {
  it("401 and 403 deny access; 403 alone is forbidden", () => {
    expect(isAccessDenied(withStatus(401))).toBe(true);
    expect(isAccessDenied(withStatus(403))).toBe(true);
    expect(isForbidden(withStatus(403))).toBe(true);
    expect(isForbidden(withStatus(401))).toBe(false);
  });

  it("an API that is down, rate limited or failing is not a denial", () => {
    expect(isAccessDenied(withStatus(429))).toBe(false);
    expect(isAccessDenied(withStatus(500))).toBe(false);
    expect(isAccessDenied(new AxiosError("Network Error", "ERR_NETWORK"))).toBe(false);
    expect(errorStatus(new AxiosError("Network Error", "ERR_NETWORK"))).toBeNull();
    expect(isAccessDenied(new FeatureDisabledError("campaigns"))).toBe(false);
  });
});

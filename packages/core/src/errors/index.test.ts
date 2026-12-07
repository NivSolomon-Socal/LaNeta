import { afterEach, describe, expect, it, vi } from "vitest";
import { reportError, setErrorReporter } from "./index";

afterEach(() => {
  setErrorReporter(null);
  vi.restoreAllMocks();
});

describe("reportError", () => {
  it("logs to console.error with the where prefix by default", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("boom");

    reportError(error, { where: "email/welcome" });

    expect(log).toHaveBeenCalledWith("[email/welcome]", error);
  });

  it("passes extra context as a last argument", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("boom");

    reportError(error, { where: "email/welcome", userId: "u1" });

    expect(log).toHaveBeenCalledWith("[email/welcome]", error, { userId: "u1" });
  });

  it("uses a reporter set with setErrorReporter, and null restores the console", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const custom = vi.fn();
    const error = new Error("boom");

    setErrorReporter(custom);
    reportError(error, { where: "x" });
    expect(custom).toHaveBeenCalledWith(error, { where: "x" });
    expect(log).not.toHaveBeenCalled();

    setErrorReporter(null);
    reportError(error, { where: "x" });
    expect(log).toHaveBeenCalledWith("[x]", error);
  });

  it("never throws: a failing reporter falls back to the console", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("boom");
    setErrorReporter(() => {
      throw new Error("reporter down");
    });

    expect(() => reportError(error, { where: "x" })).not.toThrow();
    expect(log).toHaveBeenCalledWith("[x]", error);
    expect(log).toHaveBeenCalledWith("[errors/reporter]", expect.objectContaining({ message: "reporter down" }));
  });
});

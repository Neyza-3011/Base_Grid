import { afterEach, describe, expect, it, vi } from "vitest";
import { reportLovableError } from "./lovable-error-reporting";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Lovable runtime error reporting privacy", () => {
  it("does not forward a thrown Response URL or token query to either telemetry sink", () => {
    const captureException = vi.fn();
    const runtimeReport = vi.fn();
    vi.stubGlobal("window", {
      location: { pathname: "/reset-password" },
      __lovableEvents: { captureException },
      __lovableReportRuntimeError: runtimeReport,
    });

    const response = new Response("sensitive body", { status: 400 });
    Object.defineProperty(response, "url", {
      value: "https://basegrid.it/reset-password?token=secret-reset-token#private",
    });

    reportLovableError(response);

    expect(captureException).toHaveBeenCalledOnce();
    const capturedError = captureException.mock.calls[0][0];
    expect(capturedError).toBeInstanceOf(Error);
    expect((capturedError as Error).message).toBe("Response 400");
    expect(JSON.stringify(captureException.mock.calls)).not.toContain("secret-reset-token");
    expect(runtimeReport).toHaveBeenCalledWith({
      message: "Response 400",
      stack: undefined,
      filename: "/reset-password",
    });
    expect(JSON.stringify(runtimeReport.mock.calls)).not.toContain("secret-reset-token");
  });
});

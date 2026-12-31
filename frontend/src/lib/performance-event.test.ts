import { describe, expect, it } from "vitest";
import { sanitizePerformanceEvent } from "./performance-event";

describe("Speed Insights event URL privacy", () => {
  it("removes query strings, fragments, and unknown path segments", () => {
    const event = {
      url: "https://basegrid.it/customers/customer-secret?token=private#section",
      metric: "FCP",
    };

    expect(sanitizePerformanceEvent(event)).toEqual({
      url: "https://basegrid.it/other",
      metric: "FCP",
    });
  });

  it("preserves safe static routes but strips query parameters", () => {
    expect(
      sanitizePerformanceEvent({
        url: "https://basegrid.it/dashboard?companyId=secret&token=private",
      }),
    ).toEqual({ url: "https://basegrid.it/dashboard" });
  });

  it.each([
    "https://basegrid.it/reset-password?token=secret",
    "https://basegrid.it/verify-email?token=secret",
    "https://basegrid.it/accept-invite?token=secret",
    "https://basegrid.it/admin",
    "https://basegrid.it/billing?customer=secret",
  ])("drops telemetry for sensitive route %s", (url) => {
    expect(sanitizePerformanceEvent({ url })).toBeNull();
  });

  it("drops malformed or relative event URLs", () => {
    expect(sanitizePerformanceEvent({ url: "not-a-url?token=secret" })).toBeNull();
    expect(sanitizePerformanceEvent({ url: "/dashboard?token=secret" })).toBeNull();
  });
});

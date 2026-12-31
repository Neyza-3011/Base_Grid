import { describe, expect, it } from "vitest";
import { getSafePerformanceRoute } from "./performance-route";

describe("safe performance route labels", () => {
  it("preserves known static routes", () => {
    expect(getSafePerformanceRoute("/")).toBe("/");
    expect(getSafePerformanceRoute("/dashboard")).toBe("/dashboard");
    expect(getSafePerformanceRoute("/interventions")).toBe("/interventions");
  });

  it("collapses dynamic or unknown paths so identifiers are not emitted as route labels", () => {
    expect(getSafePerformanceRoute("/customers/cus_123-secret")).toBe("/other");
    expect(getSafePerformanceRoute("/reports/123")).toBe("/other");
    expect(getSafePerformanceRoute("/admin/super-dashboard")).toBe("/other");
    expect(getSafePerformanceRoute("/unknown-route")).toBe("/other");
  });

  it("rejects malformed route labels containing query strings or fragments", () => {
    expect(getSafePerformanceRoute("/dashboard?token=secret")).toBe("/other");
    expect(getSafePerformanceRoute("/reports#private")).toBe("/other");
    expect(getSafePerformanceRoute("customers/123")).toBe("/other");
  });
});

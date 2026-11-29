import { describe, expect, it } from "vitest";
import { getAnalyticsPage } from "./analytics";

describe("analytics page allow-list", () => {
  it("maps only fixed, non-sensitive route paths to analytics labels", () => {
    expect(getAnalyticsPage("/")).toEqual({ pagePath: "/", pageTitle: "landing" });
    expect(getAnalyticsPage("/dashboard")).toEqual({
      pagePath: "/dashboard",
      pageTitle: "dashboard",
    });
    expect(getAnalyticsPage("/wizard")).toEqual({
      pagePath: "/wizard",
      pageTitle: "report_wizard",
    });
  });

  it("does not track auth-token, invitation, billing, admin, or unknown routes", () => {
    expect(getAnalyticsPage("/reset-password")).toBeNull();
    expect(getAnalyticsPage("/verify-email")).toBeNull();
    expect(getAnalyticsPage("/accept-invite")).toBeNull();
    expect(getAnalyticsPage("/billing")).toBeNull();
    expect(getAnalyticsPage("/admin/super-dashboard")).toBeNull();
    expect(getAnalyticsPage("/customers/123")).toBeNull();
  });
});

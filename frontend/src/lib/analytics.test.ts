import { describe, expect, it } from "vitest";
import { getAnalyticsPage, parseStoredAnalyticsConsent } from "./analytics";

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

describe("stored analytics consent", () => {
  it("preserves previous explicit accepted and rejected choices", () => {
    expect(parseStoredAnalyticsConsent("accepted")?.analytics).toBe(true);
    expect(parseStoredAnalyticsConsent("rejected")?.analytics).toBe(false);
  });

  it("reads versioned preferences and preserves an explicit disabled choice", () => {
    expect(
      parseStoredAnalyticsConsent(
        JSON.stringify({ version: 1, analytics: true, updatedAt: "2026-11-30T12:00:00.000Z" }),
      ),
    ).toEqual({ version: 1, analytics: true, updatedAt: "2026-11-30T12:00:00.000Z" });
    expect(
      parseStoredAnalyticsConsent(
        JSON.stringify({ version: 1, analytics: false, updatedAt: "2026-11-30T12:00:00.000Z" }),
      )?.analytics,
    ).toBe(false);
  });

  it("fails closed for missing, malformed, or unsupported preferences", () => {
    expect(parseStoredAnalyticsConsent(null)).toBeNull();
    expect(parseStoredAnalyticsConsent("not-json")).toBeNull();
    expect(
      parseStoredAnalyticsConsent(JSON.stringify({ version: 2, analytics: true, updatedAt: "x" })),
    ).toBeNull();
    expect(
      parseStoredAnalyticsConsent(JSON.stringify({ version: 1, analytics: "yes", updatedAt: "x" })),
    ).toBeNull();
  });
});

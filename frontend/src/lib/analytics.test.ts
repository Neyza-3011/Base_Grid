import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getAnalyticsPage,
  parseStoredAnalyticsConsent,
  setAnalyticsConsent,
  trackAnalyticsEvent,
  trackAnalyticsPageView,
} from "./analytics";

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
    expect(
      parseStoredAnalyticsConsent(
        JSON.stringify({ version: 1, analytics: true, updatedAt: "not-a-timestamp" }),
      ),
    ).toBeNull();
    expect(
      parseStoredAnalyticsConsent(JSON.stringify({ version: 1, analytics: true, updatedAt: "" })),
    ).toBeNull();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("analytics consent persistence failures", () => {
  it("keeps an explicit rejection effective when localStorage cannot overwrite stale accepted consent", () => {
    const staleAcceptedConsent = JSON.stringify({
      version: 1,
      analytics: true,
      updatedAt: "2026-12-01T12:00:00.000Z",
    });
    let storedConsent: string | null = staleAcceptedConsent;
    const localStorage = {
      getItem: vi.fn(() => storedConsent),
      setItem: vi.fn(() => {
        throw new Error("Storage unavailable");
      }),
      removeItem: vi.fn(() => {
        storedConsent = null;
      }),
    };
    const fakeWindow = {
      localStorage,
      location: { pathname: "/dashboard", origin: "https://basegrid.test" },
      dataLayer: [] as unknown[],
      gtag: vi.fn(),
    };
    const fakeDocument = {
      cookie: "_ga=stale",
      querySelector: vi.fn(() => null),
      createElement: vi.fn(() => ({ async: false, src: "", dataset: {} })),
      head: { appendChild: vi.fn() },
    };

    vi.stubGlobal("window", fakeWindow);
    vi.stubGlobal("document", fakeDocument);

    setAnalyticsConsent(false);
    trackAnalyticsPageView("/dashboard");
    trackAnalyticsEvent("login");

    expect(fakeWindow.dataLayer).toEqual([]);
    expect(localStorage.removeItem).toHaveBeenCalledWith("basegrid_analytics_consent");
    expect(storedConsent).toBeNull();
    expect(localStorage.getItem).not.toHaveBeenCalled();
    expect(fakeWindow.gtag).toHaveBeenCalledWith(
      "consent",
      "update",
      expect.objectContaining({ analytics_storage: "denied" }),
    );
  });
});

import { describe, expect, it } from "vitest";
import { isCompanyTrialReadOnly } from "./company-trial-access";

describe("company trial write access", () => {
  const expiry = "2026-12-25T12:00:00.000Z";

  it("does not retroactively restrict legacy companies without trial dates", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: null, trialEndsAt: null, stripeSubscriptionStatus: "Non configurato" })).toBe(false);
  });

  it("keeps an unpaid trial read-only while the 14-day window is active", () => {
    const now = Date.now();
    const company = {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    };
    expect(isCompanyTrialReadOnly(company)).toBe(true);
  });

  it("keeps explicitly active paid subscriptions writable after trial expiry", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "active" })).toBe(false);
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "Attivo (Piano Base)" })).toBe(false);
  });

  it("fails closed on malformed or partial persisted trial timestamps", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: "not-a-date", stripeSubscriptionStatus: "Non configurato" })).toBe(true);
    expect(isCompanyTrialReadOnly({ trialStartedAt: "not-a-date", trialEndsAt: expiry, stripeSubscriptionStatus: "Non configurato" })).toBe(true);
    expect(isCompanyTrialReadOnly({ trialStartedAt: null, trialEndsAt: expiry, stripeSubscriptionStatus: "Non configurato" })).toBe(true);
  });

  it("does not treat arbitrary active-looking subscription labels as paid", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "Attivo (Piano inesistente)" })).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { isCompanyTrialReadOnly } from "./company-trial-access";

describe("company trial write access", () => {
  const expiry = "2026-12-25T12:00:00.000Z";

  it("does not retroactively restrict legacy companies without trial dates", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: null, trialEndsAt: null, stripeSubscriptionStatus: "Non configurato" }, Date.parse(expiry) + 1)).toBe(false);
  });

  it("allows writes before expiry and switches to read-only at the exact expiry instant", () => {
    const company = { trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "Non configurato" };
    expect(isCompanyTrialReadOnly(company, Date.parse(expiry) - 1)).toBe(false);
    expect(isCompanyTrialReadOnly(company, Date.parse(expiry))).toBe(true);
  });

  it("keeps explicitly active paid subscriptions writable after trial expiry", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "active" }, Date.parse(expiry) + 1)).toBe(false);
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "Attivo (Piano Base)" }, Date.parse(expiry) + 1)).toBe(false);
  });

  it("fails closed on malformed or partial persisted trial timestamps", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: "not-a-date", stripeSubscriptionStatus: "Non configurato" })).toBe(true);
    expect(isCompanyTrialReadOnly({ trialStartedAt: "not-a-date", trialEndsAt: expiry, stripeSubscriptionStatus: "Non configurato" })).toBe(true);
    expect(isCompanyTrialReadOnly({ trialStartedAt: null, trialEndsAt: expiry, stripeSubscriptionStatus: "Non configurato" })).toBe(true);
  });

  it("does not treat arbitrary active-looking subscription labels as paid", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: "2026-12-11T12:00:00.000Z", trialEndsAt: expiry, stripeSubscriptionStatus: "Attivo (Piano inesistente)" }, Date.parse(expiry) + 1)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { isCompanyTrialReadOnly } from "./company-trial-access";

describe("company trial write access", () => {
  const expiry = "2026-12-25T12:00:00.000Z";

  it("does not retroactively restrict legacy companies without trial dates", () => {
    expect(isCompanyTrialReadOnly({ trialEndsAt: null, stripeSubscriptionStatus: "Non configurato" }, Date.parse(expiry) + 1)).toBe(false);
  });

  it("allows writes before expiry and switches to read-only at the exact expiry instant", () => {
    const company = { trialEndsAt: expiry, stripeSubscriptionStatus: "Non configurato" };
    expect(isCompanyTrialReadOnly(company, Date.parse(expiry) - 1)).toBe(false);
    expect(isCompanyTrialReadOnly(company, Date.parse(expiry))).toBe(true);
  });

  it("keeps explicitly active paid subscriptions writable after trial expiry", () => {
    expect(isCompanyTrialReadOnly({ trialEndsAt: expiry, stripeSubscriptionStatus: "active" }, Date.parse(expiry) + 1)).toBe(false);
    expect(isCompanyTrialReadOnly({ trialEndsAt: expiry, stripeSubscriptionStatus: "Attivo (Piano Base)" }, Date.parse(expiry) + 1)).toBe(false);
  });

  it("fails closed on malformed trial expiry timestamps", () => {
    expect(isCompanyTrialReadOnly({ trialEndsAt: "not-a-date", stripeSubscriptionStatus: "Non configurato" })).toBe(true);
  });
});

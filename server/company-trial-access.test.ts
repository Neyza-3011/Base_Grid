import { describe, expect, it } from "vitest";
import { isCompanyTrialReadOnly } from "./company-trial-access";

describe("company trial write access", () => {
  const expiry = "2026-12-25T12:00:00.000Z";

  it("does not retroactively restrict legacy companies without trial dates", () => {
    expect(isCompanyTrialReadOnly({ trialStartedAt: null, trialEndsAt: null, stripeSubscriptionStatus: "Non configurato" })).toBe(false);
  });

  it("allows writes during an unpaid trial until the exclusive expiry instant", () => {
    const now = Date.now();
    const company = {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    };
    const expiry = Date.parse(company.trialEndsAt);
    expect(isCompanyTrialReadOnly(company, expiry - 1)).toBe(false);
    expect(isCompanyTrialReadOnly(company, expiry)).toBe(true);
    expect(isCompanyTrialReadOnly(company, expiry + 1)).toBe(true);
  });

  it("keeps writes disabled before the persisted trial start time", () => {
    const company = {
      trialStartedAt: "2026-12-30T12:00:00.000Z",
      trialEndsAt: "2027-01-13T12:00:00.000Z",
      stripeSubscriptionStatus: "Non configurato",
    };
    expect(isCompanyTrialReadOnly(company, Date.parse("2026-12-29T12:00:00.000Z"))).toBe(true);
    expect(isCompanyTrialReadOnly(company, Date.parse("2026-12-30T12:00:00.000Z"))).toBe(false);
  });

  it("keeps explicitly active paid subscriptions writable before the trial start", () => {
    const company = {
      trialStartedAt: "2026-12-30T12:00:00.000Z",
      trialEndsAt: "2027-01-13T12:00:00.000Z",
      stripeSubscriptionStatus: "active",
    };
    expect(isCompanyTrialReadOnly(company, Date.parse("2026-12-29T12:00:00.000Z"))).toBe(false);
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

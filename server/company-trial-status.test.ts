import { describe, expect, it } from "vitest";
import { buildCompanyTrialStatus } from "./company-trial-status";

describe("company trial status summary", () => {
  const company = {
    trialStartedAt: "2026-12-11T12:00:00.000Z",
    trialEndsAt: "2026-12-25T12:00:00.000Z",
    stripeSubscriptionStatus: "Non configurato",
  };

  it("reports remaining days while the trial is active", () => {
    expect(buildCompanyTrialStatus(company, Date.parse("2026-12-24T12:00:00.000Z"))).toMatchObject({
      status: "active_trial",
      daysRemaining: 1,
    });
  });

  it("marks the trial expired at the exclusive expiry boundary", () => {
    expect(buildCompanyTrialStatus(company, Date.parse(company.trialEndsAt))).toMatchObject({
      status: "expired",
      daysRemaining: 0,
    });
  });

  it("does not grant legacy companies a retroactive trial", () => {
    expect(buildCompanyTrialStatus({ trialStartedAt: null, trialEndsAt: null, stripeSubscriptionStatus: "Non configurato" })).toEqual({
      status: "legacy",
      trialStartedAt: null,
      trialEndsAt: null,
      daysRemaining: null,
    });
  });

  it("does not present a future-dated trial as active", () => {
    const futureTrial = {
      trialStartedAt: "2026-12-30T12:00:00.000Z",
      trialEndsAt: "2027-01-13T12:00:00.000Z",
      stripeSubscriptionStatus: "Non configurato",
    };
    expect(
      buildCompanyTrialStatus(futureTrial, Date.parse("2026-12-29T12:00:00.000Z")),
    ).toMatchObject({ status: "expired", daysRemaining: 0 });
  });

  it("prefers an active paid plan over an expired trial", () => {
    expect(buildCompanyTrialStatus({ ...company, stripeSubscriptionStatus: "active" }, Date.parse(company.trialEndsAt))).toMatchObject({ status: "active_plan" });
  });

  it("fails closed when the persisted trial end is not after its start", () => {
    expect(
      buildCompanyTrialStatus(
        { ...company, trialEndsAt: "2026-12-10T12:00:00.000Z" },
        Date.parse("2026-12-12T12:00:00.000Z"),
      ),
    ).toMatchObject({ status: "expired", daysRemaining: 0 });
  });

  it("does not report malformed persisted dates as an active trial", () => {
    expect(buildCompanyTrialStatus({ ...company, trialEndsAt: "invalid" }, Date.now()).status).toBe("expired");
    expect(buildCompanyTrialStatus({ ...company, trialStartedAt: "invalid" }, Date.now()).status).toBe("expired");
  });

  it.each(["active", "paid", "attivo", "Attivo (Piano Base)", "Attivo (Piano Team Pro)"])(
    "recognizes the explicitly supported paid status %s",
    (stripeSubscriptionStatus) => {
      expect(
        buildCompanyTrialStatus(
          { ...company, stripeSubscriptionStatus },
          Date.parse(company.trialEndsAt),
        ).status,
      ).toBe("active_plan");
    },
  );

  it("does not treat arbitrary active-looking subscription labels as a paid plan", () => {
    expect(buildCompanyTrialStatus({ ...company, stripeSubscriptionStatus: "Attivo (Piano inesistente)" }, Date.parse(company.trialEndsAt)).status).toBe("expired");
  });
});

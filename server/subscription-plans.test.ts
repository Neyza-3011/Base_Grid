import { describe, expect, it } from "vitest";
import { getSubscriptionPlan, getSubscriptionPlanOrThrow, SUBSCRIPTION_PLANS } from "./subscription-plans";

describe("commercial subscription plan catalogue", () => {
  it("defines the published monthly prices and user caps", () => {
    expect(Object.values(SUBSCRIPTION_PLANS).map(({ id, monthlyPriceEur, maxUsers }) => ({
      id,
      monthlyPriceEur,
      maxUsers,
    }))).toEqual([
      { id: "starter", monthlyPriceEur: 39, maxUsers: 3 },
      { id: "team", monthlyPriceEur: 69, maxUsers: 6 },
      { id: "business", monthlyPriceEur: 99, maxUsers: 10 },
      { id: "business_plus", monthlyPriceEur: 149, maxUsers: 20 },
    ]);
  });

  it("defines asset register and branding feature gates by plan", () => {
    expect(SUBSCRIPTION_PLANS.starter.features).toEqual({ assetRegister: false, companyBranding: false });
    expect(SUBSCRIPTION_PLANS.team.features).toEqual({ assetRegister: true, companyBranding: false });
    expect(SUBSCRIPTION_PLANS.business.features).toEqual({ assetRegister: true, companyBranding: true });
    expect(SUBSCRIPTION_PLANS.business_plus.features).toEqual({ assetRegister: true, companyBranding: true });
  });

  it("fails closed for missing, unknown, and non-string plan identifiers", () => {
    expect(getSubscriptionPlan(undefined)).toBeNull();
    expect(getSubscriptionPlan(null)).toBeNull();
    expect(getSubscriptionPlan("enterprise")).toBeNull();
    expect(getSubscriptionPlan({ id: "business" })).toBeNull();
    expect(() => getSubscriptionPlanOrThrow("enterprise")).toThrow("Unknown subscription plan");
  });

  it("freezes the plan catalogue and nested values at runtime", () => {
    const plan = getSubscriptionPlan("starter");
    expect(plan).not.toBeNull();
    expect(Object.isFrozen(SUBSCRIPTION_PLANS)).toBe(true);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan?.features)).toBe(true);
    expect(Object.isFrozen(plan?.includedCapabilities)).toBe(true);

    expect(Reflect.set(plan as object, "maxUsers", 999)).toBe(false);
    expect(Reflect.set(plan!.features, "assetRegister", true)).toBe(false);
    expect(Reflect.set(plan!.includedCapabilities, "0", "Injected capability")).toBe(false);

    expect(getSubscriptionPlan("starter")?.maxUsers).toBe(3);
    expect(getSubscriptionPlan("starter")?.features.assetRegister).toBe(false);
    expect(getSubscriptionPlan("starter")?.includedCapabilities[0]).toBe("Gestione clienti e sedi");
  });
});

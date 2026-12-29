import { describe, expect, it, vi } from "vitest";
import { requirePlanFeature } from "./plan-entitlements";

function invoke(planId: string | null | undefined, feature: "assetRegister" | "companyBranding", role = "owner", includeCompanyContext = true) {
  const req = {
    user: { role },
    ...(includeCompanyContext ? { company: planId ? { subscriptionPlanId: planId } : {} } : {}),
  } as any;
  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  } as any;
  const next = vi.fn();
  requirePlanFeature(feature)(req, response, next);
  return { response, next };
}

describe("server-side plan feature gate", () => {
  it("preserves existing behavior for legacy tenants without an assigned plan", () => {
    expect(invoke(null, "assetRegister").next).toHaveBeenCalledOnce();
  });

  it("does not apply tenant plan limits to the platform superadmin", () => {
    expect(invoke("starter", "assetRegister", "superadmin").next).toHaveBeenCalledOnce();
    expect(invoke("starter", "companyBranding", "superadmin").next).toHaveBeenCalledOnce();
  });

  it("denies asset register access for Starter", () => {
    const result = invoke("starter", "assetRegister");
    expect(result.response.status).toHaveBeenCalledWith(403);
    expect(result.response.json).toHaveBeenCalledWith(expect.objectContaining({ code: "PLAN_FEATURE_NOT_INCLUDED" }));
    expect(result.next).not.toHaveBeenCalled();
  });

  it("allows asset register access for Team and above", () => {
    expect(invoke("team", "assetRegister").next).toHaveBeenCalledOnce();
    expect(invoke("business", "assetRegister").next).toHaveBeenCalledOnce();
    expect(invoke("business_plus", "assetRegister").next).toHaveBeenCalledOnce();
  });

  it("denies branding for Team and allows Business", () => {
    expect(invoke("team", "companyBranding").response.status).toHaveBeenCalledWith(403);
    expect(invoke("business", "companyBranding").next).toHaveBeenCalledOnce();
  });

  it("fails closed when the authenticated tenant context is missing", () => {
    const result = invoke(null, "assetRegister", "owner", false);
    expect(result.response.status).toHaveBeenCalledWith(403);
    expect(result.response.json).toHaveBeenCalledWith(expect.objectContaining({ code: "PLAN_CONTEXT_MISSING" }));
    expect(result.next).not.toHaveBeenCalled();
  });

  it("fails closed for an unknown assigned plan", () => {
    const result = invoke("enterprise", "assetRegister");
    expect(result.response.status).toHaveBeenCalledWith(403);
    expect(result.response.json).toHaveBeenCalledWith(expect.objectContaining({ code: "PLAN_CONFIGURATION_INVALID" }));
    expect(result.next).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyService } from "./company.service";
import type { IDatabaseAdapter } from "../db";
import { ForbiddenError } from "../errors";
import type { CompanyRecord } from "../types";

const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";

describe("CompanyService company branding entitlement", () => {
  let company: CompanyRecord;
  let service: CompanyService;
  let updateCompany: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    company = {
      id: "company-branding-test",
      name: "Elettro Test Srl",
      address: "Via Roma 1",
      maxUsers: 3,
      featurePdfExport: true,
      subscriptionPlanId: "starter",
      logoDataUrl: VALID_PNG,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    updateCompany = vi.fn(async (_id: string, updates: Partial<CompanyRecord>) => {
      company = { ...company, ...updates };
      return { ...company };
    });
    const db = {
      findCompanyById: vi.fn(async (id: string) => id === company.id ? { ...company } : null),
      findCompanyWithLogoById: vi.fn(async (id: string) => id === company.id ? { ...company } : null),
      updateCompany,
    } as unknown as IDatabaseAdapter;
    service = new CompanyService(db);
  });

  it.each(["starter", "team"])("never returns stored logo data for the %s plan", async (planId) => {
    company.subscriptionPlanId = planId;
    const result = await service.getCompanySettings(company.id);
    expect(result.logoDataUrl).toBeNull();
  });

  it("returns stored logo data for the Business plan", async () => {
    company.subscriptionPlanId = "business";
    const result = await service.getCompanySettings(company.id);
    expect(result.logoDataUrl).toBe(VALID_PNG);
  });

  it("rejects logo updates for plans without company branding before persistence", async () => {
    company.subscriptionPlanId = "team";

    await expect(
      service.updateCompanySettings(company.id, { logoDataUrl: VALID_PNG }, "owner"),
    ).rejects.toThrow(ForbiddenError);

    expect(updateCompany).not.toHaveBeenCalled();
  });

  it("allows a valid logo update for the Business plan", async () => {
    company.subscriptionPlanId = "business";
    await service.updateCompanySettings(company.id, { logoDataUrl: VALID_PNG }, "owner");
    expect(updateCompany).toHaveBeenCalledWith(company.id, { logoDataUrl: VALID_PNG });
  });
});

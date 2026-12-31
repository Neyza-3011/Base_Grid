import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyService } from "./services/company.service";
import type { IDatabaseAdapter } from "./db";
import { ValidationError } from "./errors";
import type { CompanyRecord } from "./types";

const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";

describe("CompanyService company-logo validation boundaries", () => {
  let service: CompanyService;
  let updateCompany: ReturnType<typeof vi.fn>;
  let company: CompanyRecord;

  beforeEach(() => {
    company = {
      id: "company-logo-test",
      name: "Elettro Test Srl",
      address: "Via Roma 1",
      maxUsers: 3,
      featurePdfExport: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      logoDataUrl: null,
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

  it("accepts a valid small PNG and persists the exact data URL", async () => {
    await service.updateCompanySettings(company.id, { logoDataUrl: VALID_PNG }, "owner");
    expect(updateCompany).toHaveBeenCalledWith(company.id, { logoDataUrl: VALID_PNG });
    expect(company.logoDataUrl).toBe(VALID_PNG);
  });

  it.each([
    ["SVG data URL", "data:image/svg+xml;base64,PHN2Zy8+"],
    ["non-canonical base64", "data:image/png;base64,AAAA===="],
    ["PNG MIME with non-PNG bytes", `data:image/png;base64,${Buffer.from("not a PNG").toString("base64")}`],
    ["JPEG marker with invalid image body", "data:image/jpeg;base64,/9j/AA=="],
  ])("rejects %s without writing company settings", async (_label, dataUrl) => {
    await expect(
      service.updateCompanySettings(company.id, { logoDataUrl: dataUrl }, "owner"),
    ).rejects.toThrow(ValidationError);
    expect(updateCompany).not.toHaveBeenCalled();
  });

  it("rejects decoded image data above 256 KiB even when the data URL is under its string cap", async () => {
    const payload = Buffer.alloc(256 * 1024 + 1, 0x61).toString("base64");
    const dataUrl = `data:image/png;base64,${payload}`;
    expect(dataUrl.length).toBeLessThan(350_000);

    await expect(
      service.updateCompanySettings(company.id, { logoDataUrl: dataUrl }, "owner"),
    ).rejects.toThrow(ValidationError);
    expect(updateCompany).not.toHaveBeenCalled();
  });
});

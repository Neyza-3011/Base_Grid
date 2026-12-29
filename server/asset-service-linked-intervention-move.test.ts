import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { ConflictError } from "./errors";
describe("AssetService linked intervention hierarchy", () => {
  it("rejects moving an asset while interventions reference it", async () => {
    const db = {
      getAssetByIdAndCompany: vi.fn().mockResolvedValue({ id: "asset-alpha", companyId: "company-alpha", customerId: "customer-alpha", locationId: "location-alpha", assetType: "quadro", name: "Quadro principale", status: "operativo", isActive: true }),
      getCustomerByIdAndCompany: vi.fn().mockResolvedValue({ id: "customer-alpha" }),
      getLocationByIdAndCompany: vi.fn().mockResolvedValue({ id: "location-new", customerId: "customer-alpha" }),
      getInterventionsByCompany: vi.fn().mockResolvedValue({ items: [{ id: "intervention-1" }] }),
      updateAsset: vi.fn()
    } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.updateAsset("company-alpha", "asset-alpha", { locationId: "location-new" })).rejects.toBeInstanceOf(ConflictError);
    expect(db.getInterventionsByCompany).toHaveBeenCalledWith("company-alpha", { assetId: "asset-alpha", limit: 1 });
    expect(db.updateAsset).not.toHaveBeenCalled();
  });
});
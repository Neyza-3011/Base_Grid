import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { NotFoundError } from "./errors";
describe("AssetService customer ownership", () => {
  it("rejects a customer that is not visible to the current company", async () => {
    const db = { getCustomerByIdAndCompany: vi.fn().mockResolvedValue(null), getLocationByIdAndCompany: vi.fn(), createAsset: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.createAsset("company-alpha", { name: "Quadro principale", customerId: "customer-company-beta", locationId: "location-alpha", assetType: "quadro" })).rejects.toBeInstanceOf(NotFoundError);
    expect(db.getCustomerByIdAndCompany).toHaveBeenCalledWith("customer-company-beta", "company-alpha");
    expect(db.getLocationByIdAndCompany).not.toHaveBeenCalled();
    expect(db.createAsset).not.toHaveBeenCalled();
  });
});
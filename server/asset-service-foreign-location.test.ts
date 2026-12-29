import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { NotFoundError } from "./errors";
describe("AssetService location ownership", () => {
  it("rejects a location that is not visible to the current company", async () => {
    const db = { getCustomerByIdAndCompany: vi.fn().mockResolvedValue({ id: "customer-alpha" }), getLocationByIdAndCompany: vi.fn().mockResolvedValue(null), createAsset: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.createAsset("company-alpha", { name: "Quadro principale", customerId: "customer-alpha", locationId: "location-company-beta", assetType: "quadro" })).rejects.toBeInstanceOf(NotFoundError);
    expect(db.getLocationByIdAndCompany).toHaveBeenCalledWith("location-company-beta", "company-alpha");
    expect(db.createAsset).not.toHaveBeenCalled();
  });
});
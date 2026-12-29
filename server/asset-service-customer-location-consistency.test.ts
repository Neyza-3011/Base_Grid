import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { BadRequestError } from "./errors";
describe("AssetService customer/location consistency", () => {
  it("rejects a location that belongs to a different customer", async () => {
    const db = { getCustomerByIdAndCompany: vi.fn().mockResolvedValue({ id: "customer-alpha" }), getLocationByIdAndCompany: vi.fn().mockResolvedValue({ id: "location-alpha", customerId: "customer-beta" }), createAsset: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.createAsset("company-alpha", { name: "Quadro principale", customerId: "customer-alpha", locationId: "location-alpha", assetType: "quadro" })).rejects.toBeInstanceOf(BadRequestError);
    expect(db.createAsset).not.toHaveBeenCalled();
  });
});
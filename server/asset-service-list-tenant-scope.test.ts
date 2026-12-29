import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";

describe("AssetService tenant-scoped lists", () => {
  it("always asks the adapter for assets within the supplied company", async () => {
    const db = { getAssetsByCompany: vi.fn().mockResolvedValue([]) } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.getAssets("company-alpha", { activeOnly: true })).resolves.toEqual([]);
    expect(db.getAssetsByCompany).toHaveBeenCalledWith("company-alpha", { activeOnly: true });
  });
});

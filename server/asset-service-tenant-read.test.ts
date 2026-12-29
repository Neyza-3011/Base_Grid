import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { NotFoundError } from "./errors";
describe("AssetService tenant-scoped reads", () => {
  it("does not resolve an asset outside the requested company scope", async () => {
    const db = { getAssetByIdAndCompany: vi.fn().mockResolvedValue(null) } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.getAssetById("company-alpha", "asset-from-company-beta")).rejects.toBeInstanceOf(NotFoundError);
    expect(db.getAssetByIdAndCompany).toHaveBeenCalledWith("asset-from-company-beta", "company-alpha");
  });
});
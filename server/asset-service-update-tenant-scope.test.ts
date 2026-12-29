import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { NotFoundError } from "./errors";

describe("AssetService tenant-scoped updates", () => {
  it("does not write an asset outside the requested company scope", async () => {
    const db = {
      getAssetByIdAndCompany: vi.fn().mockResolvedValue(null),
      updateAsset: vi.fn(),
    } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.updateAsset("company-alpha", "asset-from-company-beta", { name: "Updated asset" }))
      .rejects.toBeInstanceOf(NotFoundError);
    expect(db.updateAsset).not.toHaveBeenCalled();
  });
});

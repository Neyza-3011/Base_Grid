import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./asset.service";

describe("AssetService list persistence failures", () => {
  it("propagates asset list query failures instead of returning an empty list", async () => {
    const storageError = new Error("asset list query failed");
    const db = { getAssetsByCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new AssetService(db as any);

    await expect(service.getAssets("company-1")).rejects.toBe(storageError);
    expect(db.getAssetsByCompany).toHaveBeenCalledWith("company-1", undefined);
  });
});

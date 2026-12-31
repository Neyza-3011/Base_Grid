import { describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../errors";
import { AssetService } from "./asset.service";

describe("AssetService database failure contracts", () => {
  it("propagates asset read errors instead of disguising them as not found", async () => {
    const storageError = new Error("postgres connection lost");
    const db = { getAssetByIdAndCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new AssetService(db as any);

    await expect(service.getAssetById("company-1", "asset-1")).rejects.toBe(storageError);
  });

  it.each(["archiveAsset", "reactivateAsset"] as const)(
    "propagates %s persistence failures",
    async (operation) => {
      const storageError = new Error("write failed");
      const db = {
        [operation]: vi.fn().mockRejectedValue(storageError),
      };
      const service = new AssetService(db as any);

      await expect(service[operation]("company-1", "asset-1")).rejects.toBe(storageError);
      expect(db[operation]).toHaveBeenCalledWith("company-1", "asset-1");
    },
  );

  it("keeps a genuine missing asset distinct from a storage failure", async () => {
    const db = { getAssetByIdAndCompany: vi.fn().mockResolvedValue(null) };
    const service = new AssetService(db as any);

    await expect(service.getAssetById("company-1", "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

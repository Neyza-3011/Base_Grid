import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { NotFoundError } from "./errors";

describe("AssetService tenant-scoped reactivation", () => {
  it("does not reactivate an asset outside the requested company", async () => {
    const db = { reactivateAsset: vi.fn().mockResolvedValue(null) } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.reactivateAsset("company-alpha", "asset-from-company-beta"))
      .rejects.toBeInstanceOf(NotFoundError);
    expect(db.reactivateAsset).toHaveBeenCalledWith("company-alpha", "asset-from-company-beta");
  });
});

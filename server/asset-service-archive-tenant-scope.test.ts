import { describe, expect, it, vi } from "vitest";
import { AssetService } from "./services/asset.service";
import { IDatabaseAdapter } from "./db";
import { NotFoundError } from "./errors";

describe("AssetService tenant-scoped archiving", () => {
  it("returns not found when the asset is not accessible to the company", async () => {
    const db = { archiveAsset: vi.fn().mockResolvedValue(null) } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);
    await expect(service.archiveAsset("company-alpha", "asset-from-company-beta"))
      .rejects.toBeInstanceOf(NotFoundError);
    expect(db.archiveAsset).toHaveBeenCalledWith("company-alpha", "asset-from-company-beta");
  });
});

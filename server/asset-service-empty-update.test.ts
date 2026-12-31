import { describe, expect, it, vi } from "vitest";
import type { IDatabaseAdapter } from "./db";
import { BadRequestError } from "./errors";
import { AssetService } from "./services/asset.service";

describe("AssetService rejects updates without editable fields", () => {
  it("rejects an empty asset update before persistence", async () => {
    const db = { updateAsset: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);

    await expect(
      service.updateAsset("company-1", "asset-1", {} as any),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(db.updateAsset).not.toHaveBeenCalled();
  });

  it("rejects caller-controlled ownership fields as the only asset update", async () => {
    const db = { updateAsset: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new AssetService(db);

    await expect(
      service.updateAsset("company-1", "asset-1", {
        companyId: "company-attacker",
        customerId: "customer-attacker",
      } as any),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(db.updateAsset).not.toHaveBeenCalled();
  });
});

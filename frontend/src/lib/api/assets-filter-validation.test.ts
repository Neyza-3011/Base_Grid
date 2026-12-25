import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAssets } from "./assets";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("asset filter enum validation", () => {
  it("rejects unknown asset types before making a request", async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchAssets({ assetType: "unknown-type" })).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects unknown statuses before making a request", async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchAssets({ status: "archived" })).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("allows valid enum filters and omits empty UI selections", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, status: 200, json: async () => [] } as Response);
    await expect(fetchAssets({ assetType: "quadro", status: "operativo" })).resolves.toEqual(
      [],
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/assets?assetType=quadro&status=operativo",
      expect.any(Object),
    );
  });
});

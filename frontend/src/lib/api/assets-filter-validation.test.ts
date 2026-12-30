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
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    } as Response);
    await expect(fetchAssets({ assetType: "quadro", status: "operativo" })).resolves.toEqual([]);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/assets?assetType=quadro&status=operativo",
      expect.any(Object),
    );
  });
});

describe("asset API successful response contract", () => {
  it("rejects an incomplete asset object instead of casting it to Asset", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ id: "asset-1" }],
    } as Response);

    await expect(fetchAssets()).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 502,
      message: "Risposta non valida dal server degli asset.",
    });
  });
});


describe("asset filter runtime type validation", () => {
  it("rejects non-string search values before making a request", async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchAssets({ search: 42 as unknown as string })).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects non-string linked entity filters before making a request", async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchAssets({ customerId: 123 as unknown as string })).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects non-boolean activeOnly values before making a request", async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchAssets({ activeOnly: "false" as unknown as boolean })).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssetsApiError, fetchAssets } from "./assets";

describe("fetchAssets limit validation", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid limit %s before making a request",
    async (limit) => {
      await expect(fetchAssets({ limit })).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 400,
        message: "Parametro limit non valido: usare un intero positivo.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it("sends a positive integer limit to the API", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    } as Response);

    await expect(fetchAssets({ limit: 25 })).resolves.toEqual([]);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/assets?limit=25",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });
});

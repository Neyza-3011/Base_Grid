import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveAsset, fetchAsset, fetchAssets, reactivateAsset, updateAsset } from "./assets";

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

describe("fetchAssets filter validation", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects search longer than the server's 255-character limit", async () => {
    await expect(fetchAssets({ search: "x".repeat(256) })).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
      message: "Il filtro di ricerca non può superare 255 caratteri.",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it.each(["customerId", "locationId"])(
    "rejects an overlong %s before making a request",
    async (filterName) => {
      const filters = { [filterName]: "x".repeat(101) } as Parameters<typeof fetchAssets>[0];
      await expect(fetchAssets(filters)).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 400,
        message: "Gli identificativi dei filtri non possono superare 100 caratteri.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it("accepts filters at the backend's length limits", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    } as Response);

    await expect(
      fetchAssets({
        search: "x".repeat(255),
        customerId: "c".repeat(100),
        locationId: "l".repeat(100),
      }),
    ).resolves.toEqual([]);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });
});

describe("fetchAssets query encoding", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("encodes reserved filter characters and preserves false boolean filters", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    } as Response);

    await expect(
      fetchAssets({
        search: "panel & inverter",
        customerId: "cust/one",
        activeOnly: false,
        limit: 10,
      }),
    ).resolves.toEqual([]);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/assets?search=panel+%26+inverter&customerId=cust%2Fone&activeOnly=false&limit=10",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });
});

describe("fetchAssets response identity validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([undefined, null, "", "   "])(
    "rejects a missing or blank asset ID in a successful list response (%s)",
    async (id) => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [
          {
            id,
            customerId: "customer-1",
            locationId: "location-1",
            assetType: "quadro",
            name: "Asset Test",
            status: "operativo",
            isActive: true,
            createdAt: "2026-12-30T10:00:00.000Z",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        ],
      } as Response);

      await expect(fetchAssets()).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 502,
      });
    },
  );
});

describe("fetchAssets response enum validation", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    {
      id: "asset-1",
      customerId: "customer-1",
      locationId: "location-1",
      assetType: "quadro",
      name: "Asset Test",
      status: "unknown-status",
      isActive: true,
      createdAt: "2026-12-30T10:00:00.000Z",
      updatedAt: "2026-12-30T10:00:00.000Z",
    },
    {
      id: "asset-1",
      customerId: "customer-1",
      locationId: "location-1",
      assetType: "unknown-type",
      name: "Asset Test",
      status: "operativo",
      isActive: true,
      createdAt: "2026-12-30T10:00:00.000Z",
      updatedAt: "2026-12-30T10:00:00.000Z",
    },
    {
      id: "asset-1",
      customerId: "customer-1",
      locationId: "location-1",
      assetType: "quadro",
      name: "Asset Test",
      status: "operativo",
      isActive: "yes",
      createdAt: "2026-12-30T10:00:00.000Z",
      updatedAt: "2026-12-30T10:00:00.000Z",
    },
  ])("rejects invalid typed fields in a successful response (%o)", async (asset) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [asset],
    } as Response);
    await expect(fetchAssets()).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 502,
    });
  });
});

describe("fetchAssets optional response field validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    { manufacturer: 42 },
    { notes: false },
    { installationDate: "not-a-date" },
    { warrantyEndDate: null },
  ])("rejects malformed optional asset fields (%o)", async (optionalFields) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        {
          id: "asset-1",
          customerId: "customer-1",
          locationId: "location-1",
          assetType: "quadro",
          name: "Asset Test",
          status: "operativo",
          isActive: true,
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: "2026-12-30T10:00:00.000Z",
          ...optionalFields,
        },
      ],
    } as Response);

    await expect(fetchAssets()).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 502,
    });
  });
});

describe("fetchAssets runtime search type validation", () => {
  it.each([123, {}, true])("rejects a non-string search value (%o)", async (search) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(fetchAssets({ search } as never)).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 400,
      message: "Il filtro di ricerca deve essere testo.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("assets API malformed successful JSON", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("normalizes an unreadable successful response to a safe 502 API error", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new SyntaxError("internal parser detail")),
    } as unknown as Response);

    await expect(fetchAssets()).rejects.toMatchObject({
      name: "AssetsApiError",
      status: 502,
      message: "Risposta non valida dal server degli impianti.",
    });
  });
});

describe("asset API entity ID validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([undefined, null, "", "   ", "x".repeat(101)])(
    "rejects an invalid ID before fetching an asset (%s)",
    async (id) => {
      globalThis.fetch = vi.fn();
      await expect(fetchAsset(id as string)).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 400,
        message: "Identificativo impianto non valido.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, "", "   ", "x".repeat(101)])(
    "rejects an invalid ID before updating an asset (%s)",
    async (id) => {
      globalThis.fetch = vi.fn();
      await expect(updateAsset(id as string, { name: "Quadro nuovo" })).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 400,
        message: "Identificativo impianto non valido.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, "", "   ", "x".repeat(101)])(
    "rejects an invalid ID before archiving an asset (%s)",
    async (id) => {
      globalThis.fetch = vi.fn();
      await expect(archiveAsset(id as string)).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 400,
        message: "Identificativo impianto non valido.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, "", "   ", "x".repeat(101)])(
    "rejects an invalid ID before reactivating an asset (%s)",
    async (id) => {
      globalThis.fetch = vi.fn();
      await expect(reactivateAsset(id as string)).rejects.toMatchObject({
        name: "AssetsApiError",
        status: 400,
        message: "Identificativo impianto non valido.",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCustomer, fetchCustomers, fetchLocations } from "./customers";

describe("customer and location search validation", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects overlong customer search before issuing a request", async () => {
    await expect(fetchCustomers("x".repeat(256))).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 400,
      message: "Il filtro di ricerca deve essere testo di massimo 255 caratteri.",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects overlong location search before issuing a request", async () => {
    await expect(fetchLocations("customer-1", { search: "x".repeat(256) })).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 400,
      message: "Il filtro di ricerca deve essere testo di massimo 255 caratteri.",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("allows a search at the server's 255-character boundary", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    } as Response);

    await expect(fetchCustomers("x".repeat(255))).resolves.toEqual([]);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });
});

describe("customer API identifier encoding", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("encodes reserved characters in a customer ID path segment", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: "customer/with?reserved",
        displayName: "Cliente",
        isActive: true,
        createdAt: "2026-12-30T10:00:00.000Z",
        updatedAt: "2026-12-30T10:00:00.000Z",
      }),
    } as Response);

    await fetchCustomer("customer/with?reserved");

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/customers/customer%2Fwith%3Freserved",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });
});

describe("customer and location API response identity validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([undefined, null, "", "   "])(
    "rejects a missing or blank customer ID in a successful list response (%s)",
    async (id) => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [{ id }],
      } as Response);

      await expect(fetchCustomers()).rejects.toMatchObject({
        name: "CustomersApiError",
        status: 502,
      });
    },
  );
});

describe("customer and location API typed field validation", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    { id: "customer-1", displayName: "" },
    { id: "customer-1", isActive: "true" },
    { id: "customer-1", createdAt: "not-a-date" },
    { id: "location-1", customerId: " " },
  ])("rejects malformed typed fields in successful entity responses (%o)", async (entity) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [entity],
    } as Response);
    await expect(fetchCustomers()).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
    });
  });
});

describe("customer and location required response fields", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects a customer response missing required fields", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ id: "customer-1" }],
    } as Response);

    await expect(fetchCustomers()).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
      message: "Risposta non valida dal server di clienti e sedi.",
    });
  });

  it("rejects a location response missing required fields", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ id: "location-1", customerId: "customer-1" }],
    } as Response);

    await expect(fetchLocations("customer-1")).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
      message: "Risposta non valida dal server di clienti e sedi.",
    });
  });
});

describe("customer and location optional response field validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects a customer with a non-string optional contact field", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        {
          id: "customer-1",
          displayName: "Cliente Test",
          email: 123,
          isActive: true,
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
      ],
    } as Response);

    await expect(fetchCustomers()).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
    });
  });

  it("rejects a location with a non-string optional address field", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        {
          id: "location-1",
          customerId: "customer-1",
          name: "Sede",
          address: "Via Roma 1",
          city: "Roma",
          province: 12,
          isActive: true,
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
      ],
    } as Response);

    await expect(fetchLocations("customer-1")).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
    });
  });
});

describe("customer and location runtime filter validation", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([123, {}, true])(
    "rejects a non-string search before requesting data (%o)",
    async (search) => {
      globalThis.fetch = vi.fn();
      await expect(fetchCustomers({ search } as never)).rejects.toMatchObject({
        name: "CustomersApiError",
        status: 400,
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(["false", 1, {}])("rejects a non-boolean activeOnly filter (%o)", async (activeOnly) => {
    globalThis.fetch = vi.fn();
    await expect(fetchCustomers({ activeOnly } as never)).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects a blank customer ID before listing locations", async () => {
    globalThis.fetch = vi.fn();
    await expect(fetchLocations("   ")).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 400,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects a successful response whose customer list payload is not an array", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [] }),
    } as Response);

    await expect(fetchCustomers()).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
    });
  });
});

describe("customer API malformed successful JSON", () => {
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

    await expect(fetchCustomers()).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 502,
      message: "Risposta non valida dal server di clienti e sedi.",
    });
  });
});

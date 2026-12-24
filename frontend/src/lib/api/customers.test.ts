import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCustomers, fetchLocations } from "./customers";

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
      message: "Il filtro di ricerca non può superare 255 caratteri.",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects overlong location search before issuing a request", async () => {
    await expect(fetchLocations("customer-1", { search: "x".repeat(256) })).rejects.toMatchObject({
      name: "CustomersApiError",
      status: 400,
      message: "Il filtro di ricerca non può superare 255 caratteri.",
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

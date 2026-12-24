import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomersApiError, fetchCustomers, fetchLocations } from "./customers";

describe("customer and location search validation", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    ["customers", () => fetchCustomers("x".repeat(256))],
    ["locations", () => fetchLocations("customer-1", { search: "x".repeat(256) })],
  ])("rejects overlong %s search before issuing a request", async (_name, invoke) => {
    await expect(invoke()).rejects.toMatchObject({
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

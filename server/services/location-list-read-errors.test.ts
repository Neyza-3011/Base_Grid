import { describe, expect, it, vi } from "vitest";
import { CustomerService } from "./customer.service";

describe("CustomerService location list persistence failures", () => {
  it("propagates customer lookup failures before listing locations", async () => {
    const storageError = new Error("customer lookup failed");
    const db = {
      getCustomerByIdAndCompany: vi.fn().mockRejectedValue(storageError),
      getLocationsByCustomerAndCompany: vi.fn(),
    };
    const service = new CustomerService(db as any);

    await expect(service.getLocations("company-1", "customer-1")).rejects.toBe(storageError);
    expect(db.getLocationsByCustomerAndCompany).not.toHaveBeenCalled();
  });

  it("propagates location list query failures instead of returning an empty list", async () => {
    const storageError = new Error("location list query failed");
    const db = {
      getCustomerByIdAndCompany: vi.fn().mockResolvedValue({
        id: "customer-1",
        companyId: "company-1",
        displayName: "Cliente Test",
      }),
      getLocationsByCustomerAndCompany: vi.fn().mockRejectedValue(storageError),
    };
    const service = new CustomerService(db as any);

    await expect(service.getLocations("company-1", "customer-1")).rejects.toBe(storageError);
    expect(db.getLocationsByCustomerAndCompany).toHaveBeenCalledWith(
      "customer-1",
      "company-1",
      undefined,
      undefined,
      undefined,
    );
  });
});

import { describe, expect, it, vi } from "vitest";
import { CustomerService } from "./customer.service";

describe("CustomerService list persistence failures", () => {
  it("propagates customer list query failures instead of returning an empty list", async () => {
    const storageError = new Error("customer list query timed out");
    const db = { getCustomersByCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new CustomerService(db as any);

    await expect(service.getCustomers("company-1")).rejects.toBe(storageError);
    expect(db.getCustomersByCompany).toHaveBeenCalledWith(
      "company-1",
      undefined,
      undefined,
      undefined,
    );
  });
});

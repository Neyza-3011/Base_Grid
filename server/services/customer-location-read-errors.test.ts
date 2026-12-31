import { describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService read failure contracts", () => {
  it("propagates customer database failures", async () => {
    const storageError = new Error("customer query timed out");
    const db = { getCustomerByIdAndCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new CustomerService(db as any);

    await expect(service.getCustomerById("company-1", "customer-1")).rejects.toBe(storageError);
  });

  it("propagates location database failures", async () => {
    const storageError = new Error("location query timed out");
    const db = { getLocationByIdAndCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new CustomerService(db as any);

    await expect(service.getLocationById("company-1", "location-1")).rejects.toBe(storageError);
  });

  it("maps genuinely missing customer and location records to NotFoundError", async () => {
    const service = new CustomerService({
      getCustomerByIdAndCompany: vi.fn().mockResolvedValue(null),
      getLocationByIdAndCompany: vi.fn().mockResolvedValue(null),
    } as any);

    await expect(service.getCustomerById("company-1", "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(service.getLocationById("company-1", "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

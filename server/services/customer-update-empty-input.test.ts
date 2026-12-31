import { describe, expect, it, vi } from "vitest";
import type { IDatabaseAdapter } from "../db";
import { BadRequestError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService rejects updates without editable fields", () => {
  it("rejects an empty customer update before persistence", async () => {
    const db = { updateCustomer: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new CustomerService(db);

    await expect(
      service.updateCustomer("company-1", "customer-1", {} as any),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(db.updateCustomer).not.toHaveBeenCalled();
  });

  it("rejects caller-controlled ownership fields as the only location update", async () => {
    const db = { updateLocation: vi.fn() } as unknown as IDatabaseAdapter;
    const service = new CustomerService(db);

    await expect(
      service.updateLocation("company-1", "location-1", {
        companyId: "company-attacker",
        customerId: "customer-attacker",
      } as any),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(db.updateLocation).not.toHaveBeenCalled();
  });
});

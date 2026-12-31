import { describe, expect, it } from "vitest";
import { DatabaseStore } from "../db";
import { NotFoundError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService tenant-scoped updates", () => {
  it("does not update a customer when the caller belongs to another company", async () => {
    const db = new DatabaseStore();
    const service = new CustomerService(db);
    const customer = await service.createCustomer("company-alpha", { displayName: "Cliente Alpha" });

    await expect(service.updateCustomer("company-beta", customer.id, { displayName: "Alterato" }))
      .rejects.toBeInstanceOf(NotFoundError);

    const original = await service.getCustomerById("company-alpha", customer.id);
    expect(original.displayName).toBe("Cliente Alpha");
  });

  it("rejects an empty update without changing the tenant-owned customer", async () => {
    const db = new DatabaseStore();
    const service = new CustomerService(db);
    const customer = await service.createCustomer("company-alpha", {
      displayName: "Cliente Alpha",
    });

    await expect(
      service.updateCustomer("company-alpha", customer.id, {}),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      service.getCustomerById("company-alpha", customer.id),
    ).resolves.toMatchObject({ displayName: "Cliente Alpha" });
  });

});
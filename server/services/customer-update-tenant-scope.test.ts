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
});

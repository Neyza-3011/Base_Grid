import { describe, expect, it } from "vitest";
import { DatabaseStore } from "../db";
import { NotFoundError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService tenant-scoped location creation", () => {
  it("rejects a foreign customer's ID and creates no location", async () => {
    const db = new DatabaseStore();
    const service = new CustomerService(db);
    const customer = await service.createCustomer("company-alpha", {
      displayName: "Cliente Alpha",
    });

    await expect(
      service.createLocation("company-beta", customer.id, {
        name: "Sede non autorizzata",
        address: "Via Roma 1",
        city: "Roma",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const locations = await db.getLocationsByCustomerAndCompany(customer.id, "company-alpha");
    expect(locations).toHaveLength(0);
  });
});

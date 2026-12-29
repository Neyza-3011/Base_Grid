import { describe, expect, it } from "vitest";
import { DatabaseStore } from "../db";
import { NotFoundError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService tenant-scoped location updates", () => {
  it("does not update a location owned by another company", async () => {
    const db = new DatabaseStore();
    const service = new CustomerService(db);
    const customer = await service.createCustomer("company-alpha", {
      displayName: "Cliente Alpha",
    });
    const location = await service.createLocation("company-alpha", customer.id, {
      name: "Sede Alpha",
      address: "Via Roma 1",
      city: "Roma",
    });

    await expect(
      service.updateLocation("company-beta", location.id, { name: "Sede Alterata" }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const original = await service.getLocationById("company-alpha", location.id);
    expect(original.name).toBe("Sede Alpha");
  });
});

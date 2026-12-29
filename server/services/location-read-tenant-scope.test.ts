import { describe, expect, it } from "vitest";
import { DatabaseStore } from "../db";
import { NotFoundError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService tenant-scoped location reads", () => {
  it("does not expose a location owned by another company", async () => {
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
      service.getLocationById("company-beta", location.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

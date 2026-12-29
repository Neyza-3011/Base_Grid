import { describe, expect, it } from "vitest";
import { DatabaseStore } from "../db";
import { NotFoundError } from "../errors";
import { CustomerService } from "./customer.service";

describe("CustomerService tenant-scoped location lifecycle", () => {
  it("rejects foreign-company archive and reactivation without changing the location", async () => {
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

    await expect(service.archiveLocation("company-beta", location.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      service.reactivateLocation("company-beta", location.id),
    ).rejects.toBeInstanceOf(NotFoundError);

    const unchanged = await service.getLocationById("company-alpha", location.id);
    expect(unchanged.isActive).toBe(true);
    expect(unchanged.name).toBe("Sede Alpha");
  });
});

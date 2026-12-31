import { describe, expect, it, vi } from "vitest";
import type { IDatabaseAdapter } from "../db";
import { CustomerService } from "./customer.service";

describe("CustomerService optional customer field clearing", () => {
  it("persists empty optional contact and profile fields as null", async () => {
    const db = {
      updateCustomer: vi.fn().mockResolvedValue({
        id: "customer-1",
        companyId: "company-1",
        displayName: "Cliente Test",
        legalName: null,
        vatNumber: null,
        taxCode: null,
        email: null,
        phoneNumber: null,
        pec: null,
        notes: null,
      }),
    } as unknown as IDatabaseAdapter;
    const service = new CustomerService(db);

    await service.updateCustomer("company-1", "customer-1", {
      legalName: "",
      vatNumber: "   ",
      taxCode: "",
      email: "",
      phoneNumber: "   ",
      pec: "",
      notes: "",
    });

    expect(db.updateCustomer).toHaveBeenCalledWith("company-1", "customer-1", {
      displayName: undefined,
      legalName: null,
      vatNumber: null,
      taxCode: null,
      email: null,
      phoneNumber: null,
      pec: null,
      notes: null,
    });
  });

  it("preserves omitted optional fields instead of clearing them", async () => {
    const db = {
      updateCustomer: vi.fn().mockResolvedValue({
        id: "customer-1",
        companyId: "company-1",
        displayName: "Cliente Test",
      }),
    } as unknown as IDatabaseAdapter;
    const service = new CustomerService(db);

    await service.updateCustomer("company-1", "customer-1", { displayName: "Cliente Aggiornato" });

    expect(db.updateCustomer).toHaveBeenCalledWith("company-1", "customer-1", {
      displayName: "Cliente Aggiornato",
      legalName: undefined,
      vatNumber: undefined,
      taxCode: undefined,
      email: undefined,
      phoneNumber: undefined,
      pec: undefined,
      notes: undefined,
    });
  });
});

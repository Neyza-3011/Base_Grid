import { describe, it, expect, beforeEach, vi } from "vitest";
import { CustomerService } from "./customer.service";
import { AssetService } from "./asset.service";
import { ReportsService } from "./reports.service";
import { InterventionService } from "./intervention.service";
import { db } from "../db";
import { BadRequestError } from "../errors";

describe("QA Validation & Standalone Report Address Fallback", () => {
  const companyId = "comp-qa-test-1";
  let customerService: CustomerService;
  let assetService: AssetService;
  let reportsService: ReportsService;
  let interventionService: InterventionService;

  beforeEach(() => {
    db.seedInitialData?.();
    customerService = new CustomerService(db);
    assetService = new AssetService(db);
    reportsService = new ReportsService(db);
    interventionService = new InterventionService(db);

    (db as any).companies?.set?.(companyId, {
      id: companyId,
      name: "QA Test Company",
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  describe("CustomerService Runtime Input Validation", () => {
    it("rejects non-object or missing/non-string displayName in createCustomer with BadRequestError", async () => {
      await expect(customerService.createCustomer(companyId, null as any)).rejects.toThrow(BadRequestError);
      await expect(customerService.createCustomer(companyId, { displayName: 123 } as any)).rejects.toThrow(BadRequestError);
      await expect(customerService.createCustomer(companyId, { displayName: "   " })).rejects.toThrow(BadRequestError);
    });

    it("rejects non-string optional fields in createCustomer with BadRequestError", async () => {
      await expect(
        customerService.createCustomer(companyId, { displayName: "Valid Name", notes: 123 as any })
      ).rejects.toThrow(BadRequestError);
    });

    it("rejects non-string or whitespace displayName and invalid optional fields in updateCustomer", async () => {
      const cust = await customerService.createCustomer(companyId, { displayName: "Valid Initial Customer" });

      await expect(customerService.updateCustomer(companyId, cust.id, { displayName: 123 as any })).rejects.toThrow(BadRequestError);
      await expect(customerService.updateCustomer(companyId, cust.id, { displayName: "   " })).rejects.toThrow(BadRequestError);
      await expect(customerService.updateCustomer(companyId, cust.id, { notes: 999 as any })).rejects.toThrow(BadRequestError);
    });

    it("rejects non-string or whitespace required/optional fields in createLocation", async () => {
      const cust = await customerService.createCustomer(companyId, { displayName: "Location Owner Cust" });

      await expect(
        customerService.createLocation(companyId, cust.id, { name: 123, address: "Via Roma", city: "Milano" } as any)
      ).rejects.toThrow(BadRequestError);

      await expect(
        customerService.createLocation(companyId, cust.id, { name: "Sede", address: true, city: "Milano" } as any)
      ).rejects.toThrow(BadRequestError);

      await expect(
        customerService.createLocation(companyId, cust.id, { name: "Sede", address: "Via Roma", city: "  " } as any)
      ).rejects.toThrow(BadRequestError);
    });

    it("rejects non-string fields in updateLocation", async () => {
      const cust = await customerService.createCustomer(companyId, { displayName: "Update Loc Cust" });
      const loc = await customerService.createLocation(companyId, cust.id, {
        name: "Sede Iniziale",
        address: "Via Roma 1",
        city: "Milano",
      });

      await expect(customerService.updateLocation(companyId, loc.id, { name: 123 as any })).rejects.toThrow(BadRequestError);
      await expect(customerService.updateLocation(companyId, loc.id, { name: "   " })).rejects.toThrow(BadRequestError);
      await expect(customerService.updateLocation(companyId, loc.id, { address: false as any })).rejects.toThrow(BadRequestError);
    });
  });

  describe("AssetService Runtime Input Validation", () => {
    it("rejects non-string optional fields in createAsset with BadRequestError", async () => {
      const cust = await customerService.createCustomer(companyId, { displayName: "Asset Cust" });
      const loc = await customerService.createLocation(companyId, cust.id, {
        name: "Asset Loc",
        address: "Via Milano 2",
        city: "Milano",
      });

      await expect(
        assetService.createAsset(companyId, {
          name: "Inverter Solar",
          customerId: cust.id,
          locationId: loc.id,
          assetType: "inverter",
          manufacturer: 12345 as any,
        })
      ).rejects.toThrow(BadRequestError);
    });

    it("rejects non-string name or optional fields in updateAsset with BadRequestError", async () => {
      const cust = await customerService.createCustomer(companyId, { displayName: "Asset Cust Update" });
      const loc = await customerService.createLocation(companyId, cust.id, {
        name: "Asset Loc Update",
        address: "Via Torino 5",
        city: "Torino",
      });
      const asset = await assetService.createAsset(companyId, {
        name: "Quadro Elettrico",
        customerId: cust.id,
        locationId: loc.id,
        assetType: "quadro",
      });

      await expect(assetService.updateAsset(companyId, asset.id, { name: 123 as any })).rejects.toThrow(BadRequestError);
      await expect(assetService.updateAsset(companyId, asset.id, { name: " " })).rejects.toThrow(BadRequestError);
      await expect(assetService.updateAsset(companyId, asset.id, { model: true as any })).rejects.toThrow(BadRequestError);
    });
  });

  describe("Operational update payload integrity", () => {
    it("rejects payloads with no editable fields before any persistence call", async () => {
      const customer = await customerService.createCustomer(companyId, { displayName: "No-op Update Customer" });
      const location = await customerService.createLocation(companyId, customer.id, {
        name: "No-op Update Site", address: "Via Test 1", city: "Roma",
      });
      const asset = await assetService.createAsset(companyId, {
        name: "No-op Update Asset", customerId: customer.id, locationId: location.id, assetType: "quadro",
      });
      const intervention = await interventionService.createIntervention(companyId, "qa-user", {
        customerId: customer.id, locationId: location.id, description: "Intervento per test no-op",
      });

      const updateCustomerSpy = vi.spyOn(db, "updateCustomer");
      const updateLocationSpy = vi.spyOn(db, "updateLocation");
      const updateAssetSpy = vi.spyOn(db, "updateAsset");
      const updateInterventionSpy = vi.spyOn(db, "updateIntervention");
      try {
        await expect(customerService.updateCustomer(companyId, customer.id, { companyId: "other-tenant" } as any))
          .rejects.toThrow(BadRequestError);
        await expect(customerService.updateLocation(companyId, location.id, { companyId: "other-tenant" } as any))
          .rejects.toThrow(BadRequestError);
        await expect(assetService.updateAsset(companyId, asset.id, { companyId: "other-tenant" } as any))
          .rejects.toThrow(BadRequestError);
        await expect(interventionService.updateIntervention(companyId, "qa-user", intervention.id, { companyId: "other-tenant" } as any))
          .rejects.toThrow(BadRequestError);

        expect(updateCustomerSpy).not.toHaveBeenCalled();
        expect(updateLocationSpy).not.toHaveBeenCalled();
        expect(updateAssetSpy).not.toHaveBeenCalled();
        expect(updateInterventionSpy).not.toHaveBeenCalled();
      } finally {
        updateCustomerSpy.mockRestore();
        updateLocationSpy.mockRestore();
        updateAssetSpy.mockRestore();
        updateInterventionSpy.mockRestore();
      }
    });
  });

  describe("ReportsService Draft Update Validation", () => {
    it("rejects an empty draft update before touching persistence", async () => {
      const customer = await customerService.createCustomer(companyId, { displayName: "Draft Update Customer" });
      const report = await reportsService.createReport(companyId, "Tecnico QA", {
        customer_id: customer.id,
        date: "2026-10-27",
        time: "10:30",
        work_hours: 0,
        status: "draft",
      });

      await expect(reportsService.updateDraftReport(companyId, report.id, {} as any))
        .rejects.toThrow("Specificare almeno un campo modificabile per il rapportino.");
    });
  });

  describe("ReportsService Standalone Report Address Fallback", () => {
    it("automatically populates client address and city from locationRecord for standalone reports", async () => {
      const cust = await customerService.createCustomer(companyId, { displayName: "Acme Standalone Client" });
      const loc = await customerService.createLocation(companyId, cust.id, {
        name: "Cantiere Principale",
        address: "Via Alessandro Volta 42",
        city: "Bologna",
      });

      // Create a standalone report (no intervention_id) supplying location_id and customer_id but omitting client_address/client_city
      const report = await reportsService.createReport(companyId, "Tecnico Mario", {
        customer_id: cust.id,
        location_id: loc.id,
        date: "2026-10-27",
        time: "10:30",
        work_hours: 2,
        status: "submitted",
      });

      expect(report.client.name).toBe("Acme Standalone Client");
      expect(report.client.address).toBe("Via Alessandro Volta 42");
      expect(report.client.city).toBe("Bologna");
    });
  });
});

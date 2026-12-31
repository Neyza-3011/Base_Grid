import { describe, expect, it, vi } from "vitest";
import { InterventionService } from "./intervention.service";

describe("InterventionService list enrichment read failures", () => {
  it("fails the list request when a linked customer batch read fails", async () => {
    const storageError = new Error("customer batch query failed");
    const intervention = {
      id: "intervention-1",
      companyId: "company-1",
      customerId: "customer-1",
      locationId: "location-1",
      description: "Inspect electrical panel",
      priority: "media",
      status: "nuovo",
      createdBy: "admin-1",
      updatedBy: "admin-1",
      createdAt: "2026-11-30T09:00:00.000Z",
      updatedAt: "2026-11-30T09:00:00.000Z",
    };
    const db = {
      getInterventionsByCompany: vi.fn().mockResolvedValue({
        items: [intervention],
        nextCursor: undefined,
        totalCount: 1,
      }),
      getCustomersByIdsAndCompany: vi.fn().mockRejectedValue(storageError),
      getLocationsByIdsAndCompany: vi.fn().mockResolvedValue([]),
      getAssetsByIdsAndCompany: vi.fn().mockResolvedValue([]),
      getUsersByIdsAndCompany: vi.fn().mockResolvedValue([]),
      getReportsByInterventionIdsAndCompany: vi.fn().mockResolvedValue([]),
    };
    const service = new InterventionService(db as any);

    await expect(service.getInterventions("company-1")).rejects.toBe(storageError);
    expect(db.getCustomersByIdsAndCompany).toHaveBeenCalledWith(["customer-1"], "company-1");
  });

  it("does not turn a database failure into an apparently empty list", async () => {
    const storageError = new Error("intervention query failed");
    const db = {
      getInterventionsByCompany: vi.fn().mockRejectedValue(storageError),
    };
    const service = new InterventionService(db as any);

    await expect(service.getInterventions("company-1")).rejects.toBe(storageError);
  });
});

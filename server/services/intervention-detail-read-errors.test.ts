import { describe, expect, it, vi } from "vitest";
import { InterventionService } from "./intervention.service";

describe("InterventionService detail linked-record read failures", () => {
  it("propagates customer read failures instead of returning partial intervention details", async () => {
    const storageError = new Error("linked customer query failed");
    const db = {
      getInterventionByIdAndCompany: vi.fn().mockResolvedValue({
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
      }),
      getCustomerByIdAndCompany: vi.fn().mockRejectedValue(storageError),
    };
    const service = new InterventionService(db as any);

    await expect(
      service.getInterventionById("company-1", "intervention-1"),
    ).rejects.toBe(storageError);
    expect(db.getInterventionByIdAndCompany).toHaveBeenCalledWith(
      "intervention-1",
      "company-1",
    );
    expect(db.getCustomerByIdAndCompany).toHaveBeenCalledWith("customer-1", "company-1");
  });
});

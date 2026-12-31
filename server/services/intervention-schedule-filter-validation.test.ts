import { describe, expect, it, vi } from "vitest";
import { BadRequestError } from "../errors";
import { InterventionService } from "./intervention.service";

function makeDb() {
  return {
    getInterventionsByCompany: vi.fn().mockResolvedValue({
      items: [],
      nextCursor: undefined,
      totalCount: 0,
    }),
    getCustomersByIdsAndCompany: vi.fn().mockResolvedValue([]),
    getLocationsByIdsAndCompany: vi.fn().mockResolvedValue([]),
    getAssetsByIdsAndCompany: vi.fn().mockResolvedValue([]),
    getUsersByIdsAndCompany: vi.fn().mockResolvedValue([]),
    getReportsByInterventionIdsAndCompany: vi.fn().mockResolvedValue([]),
  };
}

describe("InterventionService schedule filter validation", () => {
  it.each([
    ["invalid calendar date", { scheduledStartFrom: "2026-02-30" }],
    ["timezone-less timestamp", { scheduledStartFrom: "2026-11-30T09:00:00" }],
    ["invalid timestamp hour", { scheduledStartTo: "2026-11-30T25:00:00Z" }],
    ["non-canonical date", { scheduledStartFrom: "30/11/2026" }],
  ])("rejects %s before database access", async (_label, filters) => {
    const db = makeDb();
    const service = new InterventionService(db as any);

    await expect(service.getInterventions("company-1", filters)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(db.getInterventionsByCompany).not.toHaveBeenCalled();
  });

  it("rejects a validly formatted but reversed date range", async () => {
    const db = makeDb();
    const service = new InterventionService(db as any);

    await expect(
      service.getInterventions("company-1", {
        scheduledStartFrom: "2026-12-01",
        scheduledStartTo: "2026-11-30",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(db.getInterventionsByCompany).not.toHaveBeenCalled();
  });

  it("allows an equal date-only range and passes the tenant-scoped filters to persistence", async () => {
    const db = makeDb();
    const service = new InterventionService(db as any);

    const result = await service.getInterventions("company-1", {
      scheduledStartFrom: "2026-11-30",
      scheduledStartTo: "2026-11-30",
    });

    expect(result.items).toEqual([]);
    expect(db.getInterventionsByCompany).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({
        scheduledStartFrom: "2026-11-30",
        scheduledStartTo: "2026-11-30",
      }),
    );
  });
});

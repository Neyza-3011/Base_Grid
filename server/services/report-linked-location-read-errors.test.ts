import { describe, expect, it, vi } from "vitest";
import { ReportsService } from "./reports.service";

describe("ReportsService linked location read failures", () => {
  it("propagates a linked-location lookup failure instead of returning an incomplete report", async () => {
    const storageError = new Error("location lookup timed out");
    const report = {
      id: "report-1",
      companyId: "company-1",
      locationId: "location-1",
    };
    const db = {
      getReportById: vi.fn().mockResolvedValue(report),
      getLocationByIdAndCompany: vi.fn().mockRejectedValue(storageError),
    };
    const service = new ReportsService(db as any);

    await expect(service.getReportById("company-1", "report-1")).rejects.toBe(storageError);
    expect(db.getReportById).toHaveBeenCalledWith("company-1", "report-1");
    expect(db.getLocationByIdAndCompany).toHaveBeenCalledWith("location-1", "company-1");
  });

  it("does not query a linked location when the report has no location", async () => {
    const report = { id: "report-2", companyId: "company-1", locationId: null };
    const db = {
      getReportById: vi.fn().mockResolvedValue(report),
      getLocationByIdAndCompany: vi.fn(),
    };
    const service = new ReportsService(db as any);

    await expect(service.getReportById("company-1", "report-2")).resolves.toEqual(report);
    expect(db.getLocationByIdAndCompany).not.toHaveBeenCalled();
  });
});

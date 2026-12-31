import { describe, expect, it, vi } from "vitest";
import { ReportsService } from "./reports.service";

describe("ReportsService list persistence failures", () => {
  it("propagates database failures instead of returning an empty report list", async () => {
    const storageError = new Error("report query timed out");
    const db = { getReportsByCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new ReportsService(db as any);

    await expect(service.listReports("company-1")).rejects.toBe(storageError);
    expect(db.getReportsByCompany).toHaveBeenCalledWith("company-1", 100);
  });

  it("does not suppress a database failure for a valid explicit limit", async () => {
    const storageError = new Error("postgres unavailable");
    const db = { getReportsByCompany: vi.fn().mockRejectedValue(storageError) };
    const service = new ReportsService(db as any);

    await expect(service.listReports("company-1", 25)).rejects.toBe(storageError);
    expect(db.getReportsByCompany).toHaveBeenCalledWith("company-1", 25);
  });
});

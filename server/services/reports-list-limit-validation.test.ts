import { describe, expect, it, vi } from "vitest";
import { ReportsService } from "./reports.service";

describe("ReportsService list limit contract", () => {
  it.each([undefined, null, "", "invalid", "1.5", "0", "-1", 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "uses the safe default limit for invalid input (%s)",
    async (rawLimit) => {
      const db = { getReportsByCompany: vi.fn().mockResolvedValue([]) };
      const service = new ReportsService(db as any);

      await expect(service.listReports("company-1", rawLimit)).resolves.toEqual([]);
      expect(db.getReportsByCompany).toHaveBeenCalledWith("company-1", 100);
    },
  );

  it.each([
    ["25", 25],
    [25, 25],
    [1000, 1000],
    [1001, 1000],
    [Number.MAX_SAFE_INTEGER, 1000],
  ])("accepts and caps a valid integer limit (%s)", async (rawLimit, expectedLimit) => {
    const db = { getReportsByCompany: vi.fn().mockResolvedValue([]) };
    const service = new ReportsService(db as any);

    await expect(service.listReports("company-1", rawLimit)).resolves.toEqual([]);
    expect(db.getReportsByCompany).toHaveBeenCalledWith("company-1", expectedLimit);
  });

  it("rejects a missing tenant before querying persistence", async () => {
    const db = { getReportsByCompany: vi.fn().mockResolvedValue([]) };
    const service = new ReportsService(db as any);

    await expect(service.listReports("")).rejects.toThrow("Company ID is required");
    expect(db.getReportsByCompany).not.toHaveBeenCalled();
  });
});

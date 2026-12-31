import { describe, expect, it, vi } from "vitest";
import { ReportsService } from "./reports.service";

describe("ReportsService linked intervention read failures", () => {
  it("propagates intervention lookup failures before attempting report persistence", async () => {
    const storageError = new Error("intervention lookup timed out");
    const db = {
      getInterventionByIdAndCompany: vi.fn().mockRejectedValue(storageError),
      createReport: vi.fn(),
    };
    const service = new ReportsService(db as any);

    await expect(
      service.createReport(
        "company-1",
        "Admin",
        { intervention_id: "intervention-1" } as any,
      ),
    ).rejects.toBe(storageError);
    expect(db.getInterventionByIdAndCompany).toHaveBeenCalledWith(
      "intervention-1",
      "company-1",
    );
    expect(db.createReport).not.toHaveBeenCalled();
  });
});

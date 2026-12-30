import { describe, expect, it } from "vitest";
import type { Report } from "@/lib/api/reports";
import {
  buildDashboardReportAnalytics,
  isApprovedReportStatus,
} from "./dashboard-report-analytics";

function report(
  date: string,
  workHours = 2,
  travelHours = 0.5,
  status: Report["status"] = "submitted",
): Report {
  return {
    id: date + status + workHours,
    date,
    time: "09:00",
    dateTimeFormatted: date,
    work_hours: workHours,
    travel_hours: travelHours,
    status,
    client: { name: "Cliente A" },
    technician: { full_name: "Tecnico A" },
    materials_status: "none",
    materials_used: [],
    created_at: "2026-12-01T09:00:00.000Z",
  };
}

describe("dashboard report analytics", () => {
  const now = new Date(2026, 11, 8, 15, 30);

  it("filters the last 30 days inclusively, excludes future/invalid dates and sorts newest first", () => {
    const result = buildDashboardReportAnalytics(
      [
        report("09/11/2026"),
        report("10/11/2026"),
        report("08/12/2026"),
        report("09/12/2026"),
        report("31/02/2026"),
      ],
      "30d",
      now,
    );

    expect(result.filteredReports.map((item) => item.date)).toEqual([
      "08/12/2026",
      "10/11/2026",
      "09/11/2026",
    ]);
    expect(result.trendData).toHaveLength(30);
    expect(result.trendData[0].label).toBe("09/11");
    expect(result.trendData.at(-1)?.label).toBe("08/12");
  });

  it("uses the current month and keeps work and travel hours separate", () => {
    const result = buildDashboardReportAnalytics(
      [report("30/11/2026"), report("01/12/2026", 3, 1.25), report("08/12/2026", 1, 0.25)],
      "month",
      now,
    );

    expect(result.filteredReports.map((item) => item.date)).toEqual(["08/12/2026", "01/12/2026"]);
    expect(result.trendData[0].label).toBe("01/12");
    expect(result.trendData[0].oreLavoro).toBe(3);
    expect(result.trendData[0].oreViaggio).toBe(1.25);
    expect(result.trendData[7].rapportini).toBe(1);
  });

  it("groups the current quarter by Monday-starting weeks", () => {
    const result = buildDashboardReportAnalytics(
      [report("30/09/2026"), report("01/10/2026"), report("08/12/2026")],
      "quarter",
      now,
    );

    expect(result.filteredReports.map((item) => item.date)).toEqual(["08/12/2026", "01/10/2026"]);
    expect(result.trendData[0].label).toBe("28/09");
    expect(result.trendData.at(-1)?.label).toBe("07/12");
    expect(result.trendData.find((point) => point.label === "07/12")?.rapportini).toBe(1);
  });

  it("returns zero-filled buckets when there are no reports in the selected period", () => {
    const result = buildDashboardReportAnalytics([report("01/01/2025")], "month", now);
    expect(result.filteredReports).toEqual([]);
    expect(result.trendData.every((point) => point.rapportini === 0)).toBe(true);
    expect(result.trendData.every((point) => point.oreLavoro === 0 && point.oreViaggio === 0)).toBe(
      true,
    );
  });

  it("rejects unsupported runtime time ranges instead of silently using the 30-day range", () => {
    expect(() => buildDashboardReportAnalytics([], "year" as never, now)).toThrow(
      "Intervallo temporale del dashboard non valido.",
    );
  });

  it("rejects an invalid reference date instead of returning misleading empty analytics", () => {
    expect(() => buildDashboardReportAnalytics([], "month", new Date("not-a-date"))).toThrow(
      "Data di riferimento del dashboard non valida.",
    );
  });
});

describe("approved report status compatibility", () => {
  it("recognizes canonical and legacy Italian approved statuses only", () => {
    expect(isApprovedReportStatus("approved")).toBe(true);
    expect(isApprovedReportStatus("Approvato")).toBe(true);
    expect(isApprovedReportStatus("submitted")).toBe(false);
    expect(isApprovedReportStatus("draft")).toBe(false);
    expect(isApprovedReportStatus(null)).toBe(false);
  });
});

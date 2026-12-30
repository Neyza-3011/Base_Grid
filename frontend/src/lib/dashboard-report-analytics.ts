import type { Report } from "@/lib/api/reports";

export type DashboardTimeRange = "30d" | "month" | "quarter";

export type DashboardTrendPoint = {
  date: string;
  label: string;
  rapportini: number;
  oreLavoro: number;
  oreViaggio: number;
};

export type DashboardReportAnalytics = {
  filteredReports: Report[];
  trendData: DashboardTrendPoint[];
  startDate: Date;
  endDate: Date;
};

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseReportDate(value: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const local = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  let year: number;
  let month: number;
  let day: number;

  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (local) {
    day = Number(local[1]);
    month = Number(local[2]);
    year = Number(local[3]);
  } else {
    return null;
  }

  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return startOfDay(parsed);
}

function startOfWeekMonday(date: Date): Date {
  const result = startOfDay(date);
  const daysSinceMonday = (result.getDay() + 6) % 7;
  result.setDate(result.getDate() - daysSinceMonday);
  return result;
}

function formatDayLabel(date: Date): string {
  return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function periodStart(range: DashboardTimeRange, today: Date): Date {
  if (range === "month") return new Date(today.getFullYear(), today.getMonth(), 1);
  if (range === "quarter") {
    const quarterStartMonth = Math.floor(today.getMonth() / 3) * 3;
    return new Date(today.getFullYear(), quarterStartMonth, 1);
  }
  const start = new Date(today);
  start.setDate(start.getDate() - 29);
  return start;
}

/** Derives period-filtered metrics and chronological chart buckets from real report dates. */
export function buildDashboardReportAnalytics(
  reports: Report[],
  range: DashboardTimeRange,
  now: Date = new Date(),
): DashboardReportAnalytics {
  if (range !== "30d" && range !== "month" && range !== "quarter") {
    throw new RangeError("Intervallo temporale del dashboard non valido.");
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new RangeError("Data di riferimento del dashboard non valida.");
  }

  const endDate = startOfDay(now);
  const startDate = periodStart(range, endDate);
  const parsedReports = reports
    .map((report) => ({ report, date: parseReportDate(report.date) }))
    .filter(
      (entry): entry is { report: Report; date: Date } =>
        entry.date !== null && entry.date >= startDate && entry.date <= endDate,
    );

  const filteredReports = parsedReports
    .slice()
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .map(({ report }) => report);

  const buckets = new Map<string, DashboardTrendPoint>();
  const cursor = new Date(startDate);
  while (cursor <= endDate) {
    const bucketDate = range === "quarter" ? startOfWeekMonday(cursor) : new Date(cursor);
    const key = toLocalDateKey(bucketDate);
    if (!buckets.has(key)) {
      buckets.set(key, {
        date: key,
        label: formatDayLabel(bucketDate),
        rapportini: 0,
        oreLavoro: 0,
        oreViaggio: 0,
      });
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  for (const { report, date } of parsedReports) {
    const bucketDate = range === "quarter" ? startOfWeekMonday(date) : date;
    const point = buckets.get(toLocalDateKey(bucketDate));
    if (!point) continue;
    point.rapportini += 1;
    point.oreLavoro += Number(report.work_hours) || 0;
    point.oreViaggio += Number(report.travel_hours) || 0;
  }

  return {
    filteredReports,
    trendData: Array.from(buckets.values()).map((point) => ({
      ...point,
      oreLavoro: Number(point.oreLavoro.toFixed(2)),
      oreViaggio: Number(point.oreViaggio.toFixed(2)),
    })),
    startDate,
    endDate,
  };
}

/** Supports canonical API status and the legacy Italian value still handled by the dashboard UI. */
export function isApprovedReportStatus(status: unknown): boolean {
  return status === "approved" || status === "Approvato";
}

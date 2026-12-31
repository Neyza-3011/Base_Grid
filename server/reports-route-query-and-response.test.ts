import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listReports: vi.fn(),
  getReportById: vi.fn(),
}));

vi.mock("./middleware/auth", () => ({
  authenticate: (req: any, _res: any, next: any) => {
    req.user = {
      id: "user-1",
      companyId: "tenant-from-auth",
      role: "owner",
      fullName: "Owner",
    };
    next();
  },
  requireRole: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("./services", () => ({
  companyService: { getCompanySettings: vi.fn() },
  reportsService: {
    listReports: mocks.listReports,
    getReportById: mocks.getReportById,
  },
}));

import { reportsRouter } from "./routes/reports";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/reports", reportsRouter);
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.statusCode ?? error.status ?? 500).json({ detail: error.message });
  });
  return app;
}

describe("reports route query and response contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listReports.mockResolvedValue([]);
    mocks.getReportById.mockResolvedValue({
      id: "report-1",
      companyId: "tenant-from-auth",
      customerId: "customer-1",
      locationId: "location-1",
      locationName: "Sede principale",
      interventionId: "intervention-1",
      date: "2026-12-01",
      time: "09:00",
      workHours: 2,
      travelHours: 0.5,
      status: "submitted",
      client: { name: "Cliente", address: "Via Roma", city: "Roma" },
      technician: { fullName: "Tecnico" },
      materialsStatus: "used",
      materialsUsed: [{ name: "Cavo", quantity: 2 }],
      notes: "Verifica quadro",
      signatureBase64: "data:image/png;base64,private-signature",
      createdAt: "2026-12-01T10:00:00.000Z",
    });
  });

  it("uses the authenticated tenant and safe default limit when limit is omitted", async () => {
    const response = await request(makeApp()).get("/api/v1/reports");

    expect(response.status).toBe(200);
    expect(mocks.listReports).toHaveBeenCalledWith("tenant-from-auth", 100);
  });

  it.each(["abc", "0", "-1", "1.5", "1e3"])("rejects invalid limit query %s before persistence", async (limit) => {
    const response = await request(makeApp()).get(`/api/v1/reports?limit=${encodeURIComponent(limit)}`);

    expect(response.status).toBe(400);
    expect(mocks.listReports).not.toHaveBeenCalled();
  });

  it("rejects repeated limit parameters instead of coercing an array", async () => {
    const response = await request(makeApp()).get("/api/v1/reports?limit=1&limit=2");

    expect(response.status).toBe(400);
    expect(mocks.listReports).not.toHaveBeenCalled();
  });

  it("caps a valid integer limit at 1000 and keeps tenant identity server-derived", async () => {
    const response = await request(makeApp()).get("/api/v1/reports?limit=1001");

    expect(response.status).toBe(200);
    expect(mocks.listReports).toHaveBeenCalledWith("tenant-from-auth", 1000);
  });

  it("omits tenant internals and raw signature bytes from report detail JSON", async () => {
    const response = await request(makeApp()).get("/api/v1/reports/report-1");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: "report-1",
      customerId: "customer-1",
      locationId: "location-1",
      interventionId: "intervention-1",
      materialsStatus: "used",
    });
    expect(response.body).not.toHaveProperty("companyId");
    expect(response.body).not.toHaveProperty("signatureBase64");
    expect(JSON.stringify(response.body)).not.toContain("private-signature");
  });
});

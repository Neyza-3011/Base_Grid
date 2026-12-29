import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "http";
import { createApp } from "./app";
import { db } from "./db";
import { tokenStore } from "./token-store";
import { generateTokens, generateCsrfToken, hashPassword } from "./security";
import { UserRole } from "./types";

let server: http.Server;
let baseUrl: string;

const companyA = "comp-tenant-alpha-reports";
const companyB = "comp-tenant-beta-reports";

beforeEach(async () => {
  process.env.JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";
  const { config } = await import("./config");
  config.EMAIL_VERIFICATION_ENABLED = false;
  db.seedInitialData?.();
  tokenStore.setAvailability(true);

  // Seed test companies
  (db as any).companies.set(companyA, {
    id: companyA,
    name: "Alpha Servizi Tecnici",
    address: "Via Test 1, Roma",
    contactEmail: "ufficio@example.test",
    contactPhone: "+39 06 1234567",
    serviceArea: "Roma e provincia",
    serviceCategories: ["installazione", "manutenzione"],
    locale: "it-IT",
    timeZone: "Europe/Rome",
    isActive: true,
    featurePdfExport: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  (db as any).companies.set(companyB, {
    id: companyB,
    name: "Beta Costruzioni Edili",
    address: "Via Test 2, Roma",
    contactEmail: "ufficio@example.test",
    contactPhone: "+39 06 7654321",
    serviceArea: "Roma e provincia",
    serviceCategories: ["installazione", "manutenzione"],
    locale: "it-IT",
    timeZone: "Europe/Rome",
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

async function createTestUserAndLogin(
  companyId: string,
  role: UserRole,
  userId = `usr-${role}-${Math.random().toString(36).slice(2, 7)}`,
  email = `${role}-${Math.random().toString(36).slice(2, 7)}@example.com`,
  isActive = true
) {
  const { hash, salt } = hashPassword("TestPassword123!");
  const user = {
    id: userId,
    email,
    fullName: `Test ${role}`,
    role,
    companyId,
    companyName: "Test Company",
    passwordHash: hash,
    salt,
    isActive,
    emailConfirmed: true,
    authVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  (db as any).users.set(user.id, user);

  const { accessToken } = generateTokens(user as any);
  const csrfToken = generateCsrfToken();

  return {
    user,
    token: accessToken,
    csrfToken,
    cookies: {
      access_token: accessToken,
      csrf_token: csrfToken,
    },
    headers: {
      "x-csrf-token": csrfToken,
    },
  };
}

async function apiRequest(
  path: string,
  options: {
    method?: string;
    body?: any;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  } = {}
) {
  const method = options.method || "GET";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...options.headers,
  };

  if (options.cookies) {
    const cookieStr = Object.entries(options.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    headers["Cookie"] = cookieStr;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let data: any = null;
  const text = await response.text();
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }

  return {
    status: response.status,
    headers: response.headers,
    data,
  };
}

describe("Reports RBAC & Multi-Tenant Authorization (server/routes/reports.ts)", () => {
  const validReportPayload = {
    client_name: "Cliente Rossi SpA",
    client_address: "Via Roma 10, Milano",
    client_city: "Milano",
    work_hours: 3.5,
    travel_hours: 1.0,
    date: "2026-10-17",
    time: "10:30",
    notes: "Intervento manutenzione caldaia",
    status: "submitted",
    materials_used: [{ name: "Guarnizione", quantity: 2 }],
  };

  describe("1. Unauthenticated Requests (401 Unauthorized)", () => {
    const anonCsrfToken = generateCsrfToken();
    const anonCookies = { csrf_token: anonCsrfToken };
    const anonHeaders = { "x-csrf-token": anonCsrfToken };

    it("rejects unauthenticated GET /api/v1/reports with 401", async () => {
      const res = await apiRequest("/api/v1/reports");
      expect(res.status).toBe(401);
    });

    it("rejects unauthenticated POST /api/v1/reports with 401 (with CSRF)", async () => {
      const res = await apiRequest("/api/v1/reports", {
        method: "POST",
        body: validReportPayload,
        cookies: anonCookies,
        headers: anonHeaders,
      });
      expect(res.status).toBe(401);
    });

    it("rejects unauthenticated GET /api/v1/reports/:id with 401", async () => {
      const res = await apiRequest("/api/v1/reports/rep-12345");
      expect(res.status).toBe(401);
    });

    it("rejects unauthenticated GET /api/v1/reports/:id/pdf with 401", async () => {
      const res = await apiRequest("/api/v1/reports/rep-12345/pdf");
      expect(res.status).toBe(401);
    });

    it("rejects unauthenticated DELETE /api/v1/reports/:id with 401 (with CSRF)", async () => {
      const res = await apiRequest("/api/v1/reports/rep-12345", {
        method: "DELETE",
        cookies: anonCookies,
        headers: anonHeaders,
      });
      expect(res.status).toBe(401);
    });
  });

  describe("2. Cliente Role Complete Exclusion (403 Forbidden across all endpoints)", () => {
    it("rejects cliente from GET /api/v1/reports (403)", async () => {
      const client = await createTestUserAndLogin(companyA, "cliente");
      const res = await apiRequest("/api/v1/reports", {
        cookies: client.cookies,
        headers: client.headers,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("Accesso negato");
    });

    it("rejects cliente from POST /api/v1/reports (403)", async () => {
      const client = await createTestUserAndLogin(companyA, "cliente");
      const res = await apiRequest("/api/v1/reports", {
        method: "POST",
        cookies: client.cookies,
        headers: client.headers,
        body: validReportPayload,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("Accesso negato");
    });

    it("rejects cliente from GET /api/v1/reports/:id (403)", async () => {
      const client = await createTestUserAndLogin(companyA, "cliente");
      const res = await apiRequest("/api/v1/reports/rep-12345", {
        cookies: client.cookies,
        headers: client.headers,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("Accesso negato");
    });

    it("rejects cliente from GET /api/v1/reports/:id/pdf (403)", async () => {
      const client = await createTestUserAndLogin(companyA, "cliente");
      const res = await apiRequest("/api/v1/reports/rep-12345/pdf", {
        cookies: client.cookies,
        headers: client.headers,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("Accesso negato");
    });

    it("rejects cliente from DELETE /api/v1/reports/:id (403)", async () => {
      const client = await createTestUserAndLogin(companyA, "cliente");
      const res = await apiRequest("/api/v1/reports/rep-12345", {
        method: "DELETE",
        cookies: client.cookies,
        headers: client.headers,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("Accesso negato");
    });
  });

  describe("3. Technician Permissions (can submit reports only for assigned interventions)", () => {
    it("blocks PDF export when the authenticated company has the feature disabled", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const report = await db.createReport(companyA, {
        client: { name: "Cliente Mario", address: "Via Roma", city: "Milano" },
        workHours: 2,
        travelHours: 0.5,
        status: "submitted",
      });
      (db as any).companies.get(companyA).featurePdfExport = false;

      const res = await apiRequest("/api/v1/reports/" + report.id + "/pdf", {
        cookies: tech.cookies,
        headers: tech.headers,
      });

      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("esportazione PDF");
    });

    it("allows technician to read reports list (200)", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const res = await apiRequest("/api/v1/reports", {
        cookies: tech.cookies,
        headers: tech.headers,
      });
      expect(res.status).toBe(200);
      expect(Array.isArray(res.data)).toBe(true);
    });

    it("allows technician to read report by id and download pdf (200)", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const report = await db.createReport(companyA, {
        client: { name: "Cliente Mario", address: "Via Roma", city: "Milano" },
        workHours: 2,
        travelHours: 0.5,
        status: "submitted",
        signatureBase64: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
      });

      const getRes = await apiRequest(`/api/v1/reports/${report.id}`, {
        cookies: tech.cookies,
        headers: tech.headers,
      });
      expect(getRes.status).toBe(200);
      expect(getRes.data.id).toBe(report.id);
      expect(getRes.data.signatureBase64).toBeUndefined();
      expect(getRes.data.companyId).toBeUndefined();

      const pdfRes = await apiRequest(`/api/v1/reports/${report.id}/pdf`, {
        cookies: tech.cookies,
        headers: tech.headers,
      });
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
      expect(pdfRes.headers.get("content-disposition")).toContain("attachment; filename=");
      expect(pdfRes.headers.get("cache-control")).toBe("no-store");
      expect(pdfRes.headers.get("pragma")).toBe("no-cache");
      expect(typeof pdfRes.data).toBe("string");
      expect(pdfRes.data.startsWith("%PDF-")).toBe(true);
      expect(pdfRes.data.trimEnd().endsWith("%%EOF")).toBe(true);
    });

    it("allows a technician to submit a report for their own assigned intervention", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const customer = await db.createCustomer(companyA, { displayName: "Cliente Consuntivo" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Sede Consuntivo",
        address: "Via Roma 10",
        city: "Roma",
      });
      const intervention = await db.createIntervention(companyA, {
        customerId: customer.id,
        locationId: location.id,
        description: "Manutenzione quadro elettrico",
        status: "in_lavorazione",
        technicianId: tech.user.id,
        createdBy: "usr-admin",
        updatedBy: "usr-admin",
      });

      const res = await apiRequest("/api/v1/reports", {
        method: "POST",
        cookies: tech.cookies,
        headers: tech.headers,
        body: {
          ...validReportPayload,
          intervention_id: intervention.id,
        },
      });

      expect(res.status).toBe(201);
      expect(res.data.intervention_id).toBe(intervention.id);
      expect(res.data.customer_id).toBe(customer.id);
      expect(res.data.location_id).toBe(location.id);
      expect(res.data.technician.full_name).toBe(tech.user.fullName);
      expect(res.data.work_hours).toBe(validReportPayload.work_hours);
      expect(res.data.travel_hours).toBe(validReportPayload.travel_hours);
      expect(res.data.materials_used).toEqual(validReportPayload.materials_used);
    });

    it("forbids a technician from creating a standalone report without an intervention", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const res = await apiRequest("/api/v1/reports", {
        method: "POST",
        cookies: tech.cookies,
        headers: tech.headers,
        body: validReportPayload,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("intervento assegnato");
    });

    it("forbids a technician from submitting a report for another technician's intervention", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const customer = await db.createCustomer(companyA, { displayName: "Cliente Altro Tecnico" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Sede Altro Tecnico",
        address: "Via Verdi 3",
        city: "Roma",
      });
      const intervention = await db.createIntervention(companyA, {
        customerId: customer.id,
        locationId: location.id,
        description: "Intervento assegnato ad altro tecnico",
        status: "in_lavorazione",
        technicianId: "usr-another-technician",
        createdBy: "usr-admin",
        updatedBy: "usr-admin",
      });

      const res = await apiRequest("/api/v1/reports", {
        method: "POST",
        cookies: tech.cookies,
        headers: tech.headers,
        body: {
          ...validReportPayload,
          intervention_id: intervention.id,
        },
      });

      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("assegnato a sé");
      expect(await db.getReportByInterventionId(companyA, intervention.id)).toBeNull();
    });

    it("strictly forbids technician from deleting reports (403)", async () => {
      const tech = await createTestUserAndLogin(companyA, "technician");
      const report = await db.createReport(companyA, {
        client: { name: "Cliente Protetto", address: "Via Po", city: "Torino" },
        workHours: 1,
      });

      const res = await apiRequest(`/api/v1/reports/${report.id}`, {
        method: "DELETE",
        cookies: tech.cookies,
        headers: tech.headers,
      });
      expect(res.status).toBe(403);
      expect(res.data.detail).toContain("Accesso negato");

      // Verify report was not deleted
      const check = await db.getReportById(companyA, report.id);
      expect(check).not.toBeNull();
    });
  });

  describe("4. Operational Roles (Create & Read allowed, Deletion forbidden)", () => {
    const operationalRoles: UserRole[] = [
      "responsabile_tecnico",
      "dispatcher",
      "commerciale",
      "amministrazione",
    ];

    for (const role of operationalRoles) {
      it(`allows '${role}' to create reports (201) and read (200), but rejects delete (403)`, async () => {
        const auth = await createTestUserAndLogin(companyA, role);

        // 1. Create -> 201
        const createRes = await apiRequest("/api/v1/reports", {
          method: "POST",
          cookies: auth.cookies,
          headers: auth.headers,
          body: {
            ...validReportPayload,
            client_name: `Committente da ${role}`,
          },
        });
        expect(createRes.status).toBe(201);
        const reportId = createRes.data.id;
        expect(reportId).toBeDefined();

        // 2. Read list -> 200
        const listRes = await apiRequest("/api/v1/reports", {
          cookies: auth.cookies,
          headers: auth.headers,
        });
        expect(listRes.status).toBe(200);

        // 3. Read single -> 200
        const getRes = await apiRequest(`/api/v1/reports/${reportId}`, {
          cookies: auth.cookies,
          headers: auth.headers,
        });
        expect(getRes.status).toBe(200);

        // 4. Delete -> 403 Forbidden
        const deleteRes = await apiRequest(`/api/v1/reports/${reportId}`, {
          method: "DELETE",
          cookies: auth.cookies,
          headers: auth.headers,
        });
        expect(deleteRes.status).toBe(403);
        expect(deleteRes.data.detail).toContain("Accesso negato");

        // Verify report was not deleted
        const check = await db.getReportById(companyA, reportId);
        expect(check).not.toBeNull();
      });
    }
  });

  describe("5. Admin & Owner Roles (Full permissions: Read, Create, Delete)", () => {
    // Platform superadmin is not a tenant-scoped role; its authority is tested at the authentication boundary.
    const adminRoles: UserRole[] = ["owner", "admin"];

    it("automatically derives customer_id from location when location_id is provided without customer_id", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");

      const customer = await db.createCustomer(companyA, { displayName: "Cliente Derivato SpA" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Cantiere Nord",
        address: "Via Nord 100",
        city: "Milano",
      });

      const res = await apiRequest("/api/v1/reports", {
        method: "POST",
        cookies: auth.cookies,
        headers: auth.headers,
        body: {
          location_id: location.id,
          client_name: "Cliente Derivato SpA",
          work_hours: 4,
          date: "2026-10-17",
          time: "14:00",
          status: "submitted",
        },
      });

      expect(res.status).toBe(201);
      expect(res.data.location_id).toBe(location.id);
      expect(res.data.customer_id).toBe(customer.id);
    });

    for (const role of adminRoles) {
      it(`allows '${role}' full lifecycle: create (201), read (200), pdf (200), and delete (200)`, async () => {
        const auth = await createTestUserAndLogin(companyA, role);

        // 1. Create -> 201
        const createRes = await apiRequest("/api/v1/reports", {
          method: "POST",
          cookies: auth.cookies,
          headers: auth.headers,
          body: {
            ...validReportPayload,
            client_name: `Committente creato da ${role}`,
          },
        });
        expect(createRes.status).toBe(201);
        const reportId = createRes.data.id;

        // 2. Read single -> 200
        const getRes = await apiRequest(`/api/v1/reports/${reportId}`, {
          cookies: auth.cookies,
          headers: auth.headers,
        });
        expect(getRes.status).toBe(200);

        // 3. Read PDF -> 200
        const pdfRes = await apiRequest(`/api/v1/reports/${reportId}/pdf`, {
          cookies: auth.cookies,
          headers: auth.headers,
        });
        expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
      expect(pdfRes.headers.get("content-disposition")).toContain("attachment; filename=");
      expect(typeof pdfRes.data).toBe("string");
      expect(pdfRes.data.startsWith("%PDF-")).toBe(true);
      expect(pdfRes.data.trimEnd().endsWith("%%EOF")).toBe(true);

        // 4. Delete -> 200
        const deleteRes = await apiRequest(`/api/v1/reports/${reportId}`, {
          method: "DELETE",
          cookies: auth.cookies,
          headers: auth.headers,
        });
        expect(deleteRes.status).toBe(200);
        expect(deleteRes.data.message).toContain("eliminato");

        // Verify report is deleted
        const check = await db.getReportById(companyA, reportId);
        expect(check).toBeNull();
      });
    }
  });

  describe("6. Multi-Tenant Strict Isolation", () => {
    it("ensures reports created by Company A cannot be seen or accessed by Company B", async () => {
      const adminA = await createTestUserAndLogin(companyA, "admin");
      const adminB = await createTestUserAndLogin(companyB, "admin");

      // Admin A creates report in Company A
      const createRes = await apiRequest("/api/v1/reports", {
        method: "POST",
        cookies: adminA.cookies,
        headers: adminA.headers,
        body: {
          ...validReportPayload,
          client_name: "Cliente Riservato Azienda A",
        },
      });
      expect(createRes.status).toBe(201);
      const reportAId = createRes.data.id;

      // Admin B lists reports -> report A must NOT be in the list
      const listBRes = await apiRequest("/api/v1/reports", {
        cookies: adminB.cookies,
        headers: adminB.headers,
      });
      expect(listBRes.status).toBe(200);
      const foundInListB = listBRes.data.some((r: any) => r.id === reportAId);
      expect(foundInListB).toBe(false);

      // Admin B tries to get report A directly by ID -> 404 Not Found
      const getSingleBRes = await apiRequest(`/api/v1/reports/${reportAId}`, {
        cookies: adminB.cookies,
        headers: adminB.headers,
      });
      expect(getSingleBRes.status).toBe(404);

      // Admin B tries to download report A's PDF -> 404 Not Found
      const getPdfBRes = await apiRequest(`/api/v1/reports/${reportAId}/pdf`, {
        cookies: adminB.cookies,
        headers: adminB.headers,
      });
      expect(getPdfBRes.status).toBe(404);
      expect(getPdfBRes.headers.get("content-type") ?? "").not.toContain("application/pdf");
      expect(String(getPdfBRes.data)).not.toContain("%PDF-");

      // Admin B tries to delete report A -> 404 Not Found
      const deleteBRes = await apiRequest(`/api/v1/reports/${reportAId}`, {
        method: "DELETE",
        cookies: adminB.cookies,
        headers: adminB.headers,
      });
      expect(deleteBRes.status).toBe(404);

      // Verify report A is intact in Company A
      const checkA = await db.getReportById(companyA, reportAId);
      expect(checkA).not.toBeNull();
      expect(checkA?.companyId).toBe(companyA);
    });
  });


  describe("7. Draft PATCH endpoint authorization and lifecycle", () => {
    const draftRecord = {
      client: { name: "Cliente Bozza", address: "Via Roma 1", city: "Roma" },
      workHours: 0,
      travelHours: 0,
      date: "2026-10-20",
      time: "09:30",
      status: "draft" as const,
      materialsUsed: [],
      notes: "Bozza iniziale",
    };

    it("allows an authorized tenant user to update a draft without changing server-owned fields", async () => {
      const admin = await createTestUserAndLogin(companyA, "admin");
      const report = await db.createReport(companyA, draftRecord);

      const res = await apiRequest(`/api/v1/reports/${report.id}`, {
        method: "PATCH",
        cookies: admin.cookies,
        headers: admin.headers,
        body: {
          client_name: "Cliente aggiornato",
          work_hours: 2.5,
          travel_hours: 0.5,
          date: "2026-10-21",
          time: "10:15",
          notes: "Bozza salvata",
          materials_status: "none",
          materials_used: [],
          status: "draft",
        },
      });

      expect(res.status).toBe(200);
      expect(res.data.id).toBe(report.id);
      expect(res.data.status).toBe("draft");
      expect(res.data.client.name).toBe("Cliente aggiornato");
      expect(res.data.work_hours).toBe(2.5);

      const persisted = await db.getReportById(companyA, report.id);
      expect(persisted?.companyId).toBe(companyA);
      expect(persisted?.technician.fullName).toBe(report.technician.fullName);
      expect(persisted?.status).toBe("draft");
      expect(persisted?.notes).toBe("Bozza salvata");
    });

    it("returns 404 when a tenant attempts to update another company's draft", async () => {
      const adminA = await createTestUserAndLogin(companyA, "admin");
      const reportB = await db.createReport(companyB, draftRecord);

      const res = await apiRequest(`/api/v1/reports/${reportB.id}`, {
        method: "PATCH",
        cookies: adminA.cookies,
        headers: adminA.headers,
        body: { notes: "Tentativo cross-tenant" },
      });

      expect(res.status).toBe(404);
      expect((await db.getReportById(companyB, reportB.id))?.notes).toBe("Bozza iniziale");
    });

    it.each([
      "company_id",
      "companyId",
      "technician_id",
      "technicianId",
      "customer_id",
      "location_id",
      "intervention_id",
    ] as const)("rejects server-owned draft field %s without mutating the report", async (field) => {
      const admin = await createTestUserAndLogin(companyA, "admin");
      const report = await db.createReport(companyA, draftRecord);
      const before = await db.getReportById(companyA, report.id);
      expect(before).toBeTruthy();

      const res = await apiRequest(`/api/v1/reports/${report.id}`, {
        method: "PATCH",
        cookies: admin.cookies,
        headers: admin.headers,
        body: { notes: "Tentativo di mass assignment", [field]: "attacker-controlled" },
      });

      expect(res.status).toBe(400);
      const after = await db.getReportById(companyA, report.id);
      expect(after?.companyId).toBe(before?.companyId);
      expect(after?.technician.fullName).toBe(before?.technician.fullName);
      expect(after?.customerId).toBe(before?.customerId);
      expect(after?.locationId).toBe(before?.locationId);
      expect(after?.interventionId).toBe(before?.interventionId);
      expect(after?.status).toBe("draft");
      expect(after?.notes).toBe(before?.notes);
    });

    it("rejects updates to submitted reports", async () => {
      const admin = await createTestUserAndLogin(companyA, "admin");
      const report = await db.createReport(companyA, {
        ...draftRecord,
        status: "submitted",
        workHours: 2,
      });

      const res = await apiRequest(`/api/v1/reports/${report.id}`, {
        method: "PATCH",
        cookies: admin.cookies,
        headers: admin.headers,
        body: { notes: "Tentativo modifica dopo invio" },
      });

      expect(res.status).toBe(400);
      expect((await db.getReportById(companyA, report.id))?.notes).toBe("Bozza iniziale");
    });

    it("denies the cliente role from PATCH even when the draft belongs to the same company", async () => {
      const client = await createTestUserAndLogin(companyA, "cliente");
      const report = await db.createReport(companyA, draftRecord);

      const res = await apiRequest(`/api/v1/reports/${report.id}`, {
        method: "PATCH",
        cookies: client.cookies,
        headers: client.headers,
        body: { notes: "Tentativo non autorizzato" },
      });

      expect(res.status).toBe(403);
      expect((await db.getReportById(companyA, report.id))?.notes).toBe("Bozza iniziale");
    });
  it.each([
    ["/api/v1/reports?limit=abc", 400],
    ["/api/v1/reports?limit=1.5", 400],
    ["/api/v1/reports?limit=0", 400],
    ["/api/v1/reports?limit=25", 200],
    ["/api/v1/reports?limit=10&limit=20", 400],
    ["/api/v1/reports?limit=9007199254740992", 400],
  ] as const)("validates report list limit: %s", async (path, expectedStatus) => {
    const admin = await createTestUserAndLogin(companyA, "admin");
    const response = await apiRequest(path, { cookies: admin.cookies });
    expect(response.status).toBe(expectedStatus);
  });

  });

  it("rejects report creation without CSRF and leaves persisted reports unchanged", async () => {
    const admin = await createTestUserAndLogin(companyA, "admin");
    const before = await db.getReportsByCompany(companyA);

    const response = await apiRequest("/api/v1/reports", {
      method: "POST", cookies: admin.cookies,
      body: { ...validReportPayload, client_name: "CSRF Must Not Persist Report" },
    });

    expect(response.status).toBe(403);
    expect(await db.getReportsByCompany(companyA)).toEqual(before);
  });

  it("rejects report deletion without CSRF and preserves the report", async () => {
    const admin = await createTestUserAndLogin(companyA, "admin");
    const createResponse = await apiRequest("/api/v1/reports", {
      method: "POST",
      cookies: admin.cookies,
      headers: admin.headers,
      body: { ...validReportPayload, client_name: "CSRF Protected Report" },
    });
    expect(createResponse.status).toBe(201);
    const reportId = createResponse.data.id;
    const before = await db.getReportById(companyA, reportId);
    expect(before).not.toBeNull();

    const deleteResponse = await apiRequest(`/api/v1/reports/${reportId}`, {
      method: "DELETE",
      cookies: admin.cookies,
    });

    expect(deleteResponse.status).toBe(403);
    expect(await db.getReportById(companyA, reportId)).toEqual(before);
  });


  it("rejects draft report updates without CSRF and preserves persisted state", async () => {
    const admin = await createTestUserAndLogin(companyA, "admin");
    const report = await db.createReport(companyA, {
      client: { name: "CSRF Draft", address: "Via Test 1", city: "Roma" },
      workHours: 0,
      travelHours: 0,
      date: "2026-10-20",
      time: "09:30",
      status: "draft" as const,
      materialsUsed: [],
      notes: "Draft must remain unchanged without CSRF",
    });
    const before = await db.getReportById(companyA, report.id);
    expect(before).not.toBeNull();

    const response = await apiRequest(`/api/v1/reports/${report.id}`, {
      method: "PATCH",
      cookies: admin.cookies,
      body: { notes: "CSRF attack must not persist" },
    });

    expect(response.status).toBe(403);
    expect(response.data.detail).toMatch(/CSRF/i);
    expect(await db.getReportById(companyA, report.id)).toEqual(before);
  });



  it("does not cache or return PDF bytes when export is disabled for the tenant", async () => {
    const tech = await createTestUserAndLogin(companyA, "technician");
    const report = await db.createReport(companyA, {
      client: { name: "PDF Feature Gate", address: "Via Test 1", city: "Roma" },
      workHours: 1,
      travelHours: 0,
      status: "submitted",
      signatureBase64: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
    });
    (db as any).companies.get(companyA).featurePdfExport = false;

    const response = await apiRequest(`/api/v1/reports/${report.id}/pdf`, {
      cookies: tech.cookies,
      headers: tech.headers,
    });

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(response.headers.get("expires")).toBe("0");
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(JSON.stringify(response.data)).not.toContain("%PDF-");
    expect(JSON.stringify(response.data)).not.toContain(report.signatureBase64);
  });

  it("rejects report deletion when CSRF header mismatches the cookie and preserves the report", async () => {
    const admin = await createTestUserAndLogin(companyA, "admin");
    const createResponse = await apiRequest("/api/v1/reports", {
      method: "POST",
      cookies: admin.cookies,
      headers: admin.headers,
      body: { ...validReportPayload, client_name: "CSRF Mismatch Report" },
    });
    expect(createResponse.status).toBe(201);
    const reportId = createResponse.data.id;
    const before = await db.getReportById(companyA, reportId);
    expect(before).not.toBeNull();

    const response = await apiRequest(`/api/v1/reports/${reportId}`, {
      method: "DELETE",
      cookies: admin.cookies,
      headers: { ...admin.headers, "x-csrf-token": "mismatched-csrf-token" },
    });

    expect(response.status).toBe(403);
    expect(await db.getReportById(companyA, reportId)).toEqual(before);
  });
});

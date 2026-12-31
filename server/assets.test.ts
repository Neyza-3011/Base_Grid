import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import http from "http";
import fs from "fs";
import path from "path";
import { createApp } from "./app";
import { db } from "./db";
import { tokenStore } from "./token-store";
import { generateTokens, generateCsrfToken, hashPassword } from "./security";
import { UserRole } from "./types";

let server: http.Server;
let baseUrl: string;

const companyA = "comp-tenant-alpha-001";
const companyB = "comp-tenant-beta-002";

beforeEach(async () => {
  process.env.JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";
  const { config } = await import("./config");
  config.EMAIL_VERIFICATION_ENABLED = false;
  db.seedInitialData?.();
  tokenStore.setAvailability(true);

  // Seed test companies so authenticate middleware resolves company
  (db as any).companies.set(companyA, {
    id: companyA,
    name: "Tenant Alpha Company",
    address: "Via Test 1, Roma",
    contactEmail: "ufficio@example.test",
    contactPhone: "+39 06 1234567",
    serviceArea: "Roma e provincia",
    serviceCategories: ["installazione", "manutenzione"],
    locale: "it-IT",
    timeZone: "Europe/Rome",
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  (db as any).companies.set(companyB, {
    id: companyB,
    name: "Tenant Beta Company",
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
  email = `${role}-${Math.random().toString(36).slice(2, 7)}@example.com`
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
    isActive: true,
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
    Accept: "application/json",
    ...options.headers,
  };

  if (options.body) {
    headers["Content-Type"] = "application/json";
  }

  if (options.cookies) {
    headers["Cookie"] = Object.entries(options.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get("content-type");
  let data: any = null;
  if (contentType && contentType.includes("application/json")) {
    data = await res.json();
  }

  return {
    status: res.status,
    data,
  };
}

describe("P1.3 Assets / Site Equipment Suite", () => {
  it("denies asset-list access for a tenant assigned to Starter", async () => {
    await db.updateCompany(companyA, { subscriptionPlanId: "starter", maxUsers: 3 });
    const auth = await createTestUserAndLogin(companyA, "admin");

    const response = await apiRequest("/api/v1/assets", { cookies: auth.cookies });

    expect(response.status).toBe(403);
    expect(response.data).toMatchObject({ code: "PLAN_FEATURE_NOT_INCLUDED" });
  });

  it("allows asset-list access for a tenant assigned to Team", async () => {
    await db.updateCompany(companyA, { subscriptionPlanId: "team", maxUsers: 6 });
    const auth = await createTestUserAndLogin(companyA, "admin");

    const response = await apiRequest("/api/v1/assets", { cookies: auth.cookies });

    expect(response.status).toBe(200);
    expect(Array.isArray(response.data)).toBe(true);
  });


  it("verifies migration 004_assets.sql exists and enforces composite foreign keys", () => {
    const migrationPath = path.resolve(process.cwd(), "server/migrations/004_assets.sql");
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, "utf-8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS assets");
    expect(sql).toContain('"companyId" VARCHAR(255) NOT NULL REFERENCES companies(id)');
    expect(sql).toContain('"customerId" VARCHAR(255) NOT NULL REFERENCES customers(id)');
    expect(sql).toContain('"locationId" VARCHAR(255) NOT NULL REFERENCES locations(id)');
    expect(sql).toContain("fk_assets_tenant_location_consistency");
    expect(sql).toContain('FOREIGN KEY ("locationId", "customerId", "companyId")');
    expect(sql).toContain('REFERENCES locations (id, "customerId", "companyId")');
  });

  describe("Relational Consistency (Customer -> Location -> Asset)", () => {
    it("rejects overlong search and relationship filter values", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const longSearch = await apiRequest(`/api/v1/assets?search=${"x".repeat(256)}`, {
        cookies: auth.cookies,
      });
      expect(longSearch.status).toBe(400);

      const longCustomerId = await apiRequest(`/api/v1/assets?customerId=${"x".repeat(101)}`, {
        cookies: auth.cookies,
      });
      expect(longCustomerId.status).toBe(400);
    });

    it("successfully creates an asset when Customer and Location belong together", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Alpha Corp" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Sede Milano",
        address: "Via Montenapoleone 1",
        city: "Milano",
      });

      const res = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: {
          customerId: customer.id,
          locationId: location.id,
          assetType: "fotovoltaico",
          name: "Impianto Solare Tetto",
          manufacturer: "SolarEdge",
          model: "SE10K",
          serialNumber: "SN-998822",
          notes: "10 kWp su falda sud",
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(res.status).toBe(201);
      expect(res.data.id).toBeDefined();
      expect(res.data.name).toBe("Impianto Solare Tetto");
      expect(res.data.customerId).toBe(customer.id);
      expect(res.data.locationId).toBe(location.id);
      expect(res.data.status).toBe("operativo");
      expect(res.data.isActive).toBe(true);
      expect(res.data.companyId).toBeUndefined(); // companyId not leaked
    });

    it("rejects asset creation if Location belongs to a different Customer (400)", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer1 = await db.createCustomer(companyA, { displayName: "Customer 1" });
      const customer2 = await db.createCustomer(companyA, { displayName: "Customer 2" });
      const locationOfCust2 = await db.createLocation(companyA, customer2.id, {
        name: "Sede Cust 2",
        address: "Via Roma 2",
        city: "Roma",
      });

      // Attempting Customer 1 + Location of Customer 2
      const res = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: {
          customerId: customer1.id,
          locationId: locationOfCust2.id,
          assetType: "quadro",
          name: "Quadro Illecito",
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(res.status).toBe(400);
      expect(res.data.detail).toContain("non appartiene al cliente indicato");
    });

    it("rejects asset creation if Location belongs to a different Tenant (404)", async () => {
      const authA = await createTestUserAndLogin(companyA, "admin");
      const customerA = await db.createCustomer(companyA, { displayName: "Customer A" });

      const customerB = await db.createCustomer(companyB, { displayName: "Customer B" });
      const locationB = await db.createLocation(companyB, customerB.id, {
        name: "Sede Tenant B",
        address: "Via B 1",
        city: "Bari",
      });

      // Tenant A attempts to use Tenant B's location
      const res = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: {
          customerId: customerA.id,
          locationId: locationB.id,
          assetType: "wallbox",
          name: "Wallbox Cross Tenant",
        },
        cookies: authA.cookies,
        headers: authA.headers,
      });

      expect(res.status).toBe(404);
      expect(res.data.detail).toContain("non trovato");
    });

    it("rejects asset update to a location owned by another tenant without partial mutation", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customerA = await db.createCustomer(companyA, { displayName: "Cliente Asset A" });
      const locationA = await db.createLocation(companyA, customerA.id, {
        name: "Sede Asset A",
        address: "Via A 1",
        city: "Roma",
      });
      const customerB = await db.createCustomer(companyB, { displayName: "Cliente Asset B" });
      const locationB = await db.createLocation(companyB, customerB.id, {
        name: "Sede Asset B",
        address: "Via B 1",
        city: "Milano",
      });
      const asset = await db.createAsset(companyA, customerA.id, locationA.id, {
        name: "Asset da proteggere",
        assetType: "quadro",
      });

      const response = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: { name: "Nome non deve persistere", locationId: locationB.id },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(response.status).toBe(404);
      const persisted = await db.getAssetByIdAndCompany(asset.id, companyA);
      expect(persisted?.name).toBe("Asset da proteggere");
      expect(persisted?.customerId).toBe(customerA.id);
      expect(persisted?.locationId).toBe(locationA.id);
      expect(await db.getAssetByIdAndCompany(asset.id, companyB)).toBeNull();
    });

    it("rejects asset update when the target location belongs to a different customer without partial mutation", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customerA = await db.createCustomer(companyA, { displayName: "Cliente Asset Primario" });
      const locationA = await db.createLocation(companyA, customerA.id, {
        name: "Sede Asset Primaria",
        address: "Via A 1",
        city: "Roma",
      });
      const customerOther = await db.createCustomer(companyA, { displayName: "Cliente Asset Secondario" });
      const locationOther = await db.createLocation(companyA, customerOther.id, {
        name: "Sede Asset Secondaria",
        address: "Via A 2",
        city: "Roma",
      });
      const asset = await db.createAsset(companyA, customerA.id, locationA.id, {
        name: "Asset relazione coerente",
        assetType: "inverter",
      });

      const response = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: { name: "Nome non deve persistere", locationId: locationOther.id },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(response.status).toBe(400);
      const persisted = await db.getAssetByIdAndCompany(asset.id, companyA);
      expect(persisted?.name).toBe("Asset relazione coerente");
      expect(persisted?.customerId).toBe(customerA.id);
      expect(persisted?.locationId).toBe(locationA.id);
    });

    it("rejects moving an asset that is attached to an intervention without partial mutation", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Cliente asset con intervento" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Sede asset originale",
        address: "Via A 10",
        city: "Roma",
      });
      const otherCustomer = await db.createCustomer(companyA, { displayName: "Cliente asset destinazione" });
      const otherLocation = await db.createLocation(companyA, otherCustomer.id, {
        name: "Sede asset destinazione",
        address: "Via A 20",
        city: "Roma",
      });
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Asset collegato",
        assetType: "quadro",
      });
      await db.createIntervention(companyA, {
        customerId: customer.id,
        locationId: location.id,
        assetId: asset.id,
        description: "Intervento che mantiene il riferimento all'asset",
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      });

      const response = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: {
          name: "Nome che non deve persistere",
          customerId: otherCustomer.id,
          locationId: otherLocation.id,
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(response.status).toBe(409);
      expect(response.data.detail).toMatch(/collegato a uno o più interventi/i);
      const persisted = await db.getAssetByIdAndCompany(asset.id, companyA);
      expect(persisted?.name).toBe("Asset collegato");
      expect(persisted?.customerId).toBe(customer.id);
      expect(persisted?.locationId).toBe(location.id);
    });

    it("maps a concurrent intervention asset-hierarchy foreign-key conflict to HTTP 409", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Cliente asset race" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Sede asset race",
        address: "Via A 30",
        city: "Roma",
      });
      const otherLocation = await db.createLocation(companyA, customer.id, {
        name: "Sede asset race destinazione",
        address: "Via A 31",
        city: "Roma",
      });
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Asset race",
        assetType: "quadro",
      });
      const foreignKeyError = Object.assign(new Error("foreign key violation"), {
        code: "23503",
        constraint: "fk_interventions_asset_hierarchy_consistency",
      });
      const updateSpy = vi.spyOn(db, "updateAsset").mockRejectedValueOnce(foreignKeyError);

      try {
        const response = await apiRequest(`/api/v1/assets/${asset.id}`, {
          method: "PUT",
          body: { locationId: otherLocation.id },
          cookies: auth.cookies,
          headers: auth.headers,
        });

        expect(response.status).toBe(409);
        expect(response.data.detail).toMatch(/collegato a uno o più interventi/i);
        const persisted = await db.getAssetByIdAndCompany(asset.id, companyA);
        expect(persisted?.name).toBe("Asset race");
        expect(persisted?.locationId).toBe(location.id);
      } finally {
        updateSpy.mockRestore();
      }
    });

    it("ignores any client-provided companyId and assigns authenticated user companyId", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Alpha Corp" });
      const location = await db.createLocation(companyA, customer.id, {
        name: "Sede Centro",
        address: "Via Po 10",
        city: "Torino",
      });

      const res = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: {
          companyId: "hacked-company-id-999", // Client attempt to override companyId
          customerId: customer.id,
          locationId: location.id,
          assetType: "batteria",
          name: "Accumulo Tesla",
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(res.status).toBe(201);
      // Verify record is stored under companyA, not hacked-company-id
      const storedAsset = await db.getAssetByIdAndCompany(res.data.id, companyA);
      expect(storedAsset).not.toBeNull();
      expect(storedAsset?.companyId).toBe(companyA);
    });
  });

  describe("CRUD, Filters, Archive and Reactivate", () => {
    it("ignores client-supplied companyId when listing assets", async () => {
      const authB = await createTestUserAndLogin(companyB, "admin");
      const customerA = await db.createCustomer(companyA, { displayName: "Tenant A Private Customer" });
      const locationA = await db.createLocation(companyA, customerA.id, { name: "Sede A", address: "Via A", city: "Roma" });
      const assetA = await db.createAsset(companyA, customerA.id, locationA.id, { name: "Asset Tenant A", assetType: "quadro" });

      const customerB = await db.createCustomer(companyB, { displayName: "Tenant B Customer" });
      const locationB = await db.createLocation(companyB, customerB.id, { name: "Sede B", address: "Via B", city: "Roma" });
      const assetB = await db.createAsset(companyB, customerB.id, locationB.id, { name: "Asset Tenant B", assetType: "quadro" });

      const response = await apiRequest(`/api/v1/assets?companyId=${encodeURIComponent(companyA)}&activeOnly=false`, {
        cookies: authB.cookies,
      });

      expect(response.status).toBe(200);
      const returnedIds = response.data.map((asset: any) => asset.id);
      expect(returnedIds).toContain(assetB.id);
      expect(returnedIds).not.toContain(assetA.id);
    });

    it("filters active assets and supports type and search", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Acme SpA" });
      const loc1 = await db.createLocation(companyA, customer.id, { name: "Sede 1", address: "A", city: "C" });
      const loc2 = await db.createLocation(companyA, customer.id, { name: "Sede 2", address: "B", city: "C" });

      const a1 = await db.createAsset(companyA, customer.id, loc1.id, {
        name: "Inverter Principale",
        assetType: "inverter",
        status: "operativo",
        isActive: true,
      });

      const a2 = await db.createAsset(companyA, customer.id, loc2.id, {
        name: "Wallbox Esterna",
        assetType: "wallbox",
        status: "manutenzione",
        isActive: false, // archived
      });

      // Filter active only (default)
      const activeRes = await apiRequest("/api/v1/assets?activeOnly=true", { cookies: auth.cookies });
      expect(activeRes.status).toBe(200);
      const activeIds = activeRes.data.map((x: any) => x.id);
      expect(activeIds).toContain(a1.id);
      expect(activeIds).not.toContain(a2.id);

      // Filter activeOnly = false (all)
      const allRes = await apiRequest("/api/v1/assets?activeOnly=false", { cookies: auth.cookies });
      expect(allRes.status).toBe(200);
      const allIds = allRes.data.map((x: any) => x.id);
      expect(allIds).toContain(a1.id);
      expect(allIds).toContain(a2.id);

      // Filter by assetType
      const typeRes = await apiRequest("/api/v1/assets?assetType=inverter&activeOnly=false", { cookies: auth.cookies });
      expect(typeRes.status).toBe(200);
      expect(typeRes.data.length).toBe(1);
      expect(typeRes.data[0].id).toBe(a1.id);

      // Search by text
      const searchRes = await apiRequest("/api/v1/assets?search=Esterna&activeOnly=false", { cookies: auth.cookies });
      expect(searchRes.status).toBe(200);
      expect(searchRes.data.length).toBe(1);
      expect(searchRes.data[0].id).toBe(a2.id);
    });

    it.each([
      "/api/v1/assets?limit=1.5",
      "/api/v1/assets?limit=10junk",
      "/api/v1/assets?limit=1&limit=2",
      "/api/v1/assets?limit=999999999999999999999",
    ])("rejects malformed asset list limit: %s", async (url) => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const res = await apiRequest(url, { cookies: auth.cookies });
      expect(res.status).toBe(400);
      expect(res.data.detail).toMatch(/limit non valido/i);
    });

    it("updates an asset including name, serialNumber and status", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Acme SpA" });
      const location = await db.createLocation(companyA, customer.id, { name: "Sede 1", address: "A", city: "C" });
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Quadro Vecchio",
        assetType: "quadro",
      });

      const updateRes = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: {
          name: "Quadro Rinnovato 2026",
          status: "manutenzione",
          serialNumber: "SN-MOD-4411",
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(updateRes.status).toBe(200);
      expect(updateRes.data.name).toBe("Quadro Rinnovato 2026");
      expect(updateRes.data.status).toBe("manutenzione");
      expect(updateRes.data.serialNumber).toBe("SN-MOD-4411");
    });

    it("rejects asset values exceeding PostgreSQL VARCHAR limits with 400", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Length Test Customer" });
      const location = await db.createLocation(companyA, customer.id, { name: "Sede", address: "Via Roma", city: "Roma" });

      const createTooLong = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: { customerId: customer.id, locationId: location.id, assetType: "quadro", name: "A".repeat(256) },
        cookies: auth.cookies,
        headers: auth.headers,
      });
      expect(createTooLong.status).toBe(400);

      const asset = await db.createAsset(companyA, customer.id, location.id, { name: "Quadro Test", assetType: "quadro" });
      const updateTooLong = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: { serialNumber: "S".repeat(256) },
        cookies: auth.cookies,
        headers: auth.headers,
      });
      expect(updateTooLong.status).toBe(400);
    });

    it("rejects invalid calendar dates for installationDate or warrantyEndDate (400)", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Acme SpA" });
      const location = await db.createLocation(companyA, customer.id, { name: "Sede 1", address: "A", city: "C" });

      // Invalid installationDate
      const res1 = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: {
          customerId: customer.id,
          locationId: location.id,
          assetType: "fotovoltaico",
          name: "Impianto Solare Bad Date",
          installationDate: "2026-02-31", // Impossible date
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(res1.status).toBe(400);
      expect(res1.data.detail).toContain("Data di installazione non valida");

      // Valid creation
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Inverter Date Test",
        assetType: "inverter",
      });

      // Invalid warrantyEndDate on PUT
      const res2 = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: {
          warrantyEndDate: "not-a-date",
        },
        cookies: auth.cookies,
        headers: auth.headers,
      });

      expect(res2.status).toBe(400);
      expect(res2.data.detail).toContain("Data fine garanzia non valida");
    });

    it("archives and reactivates an asset non-destructively", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const customer = await db.createCustomer(companyA, { displayName: "Acme SpA" });
      const location = await db.createLocation(companyA, customer.id, { name: "Sede 1", address: "A", city: "C" });
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Pompa di Calore",
        assetType: "climatizzazione",
        isActive: true,
      });

      // Archive
      const archRes = await apiRequest(`/api/v1/assets/${asset.id}/archive`, {
        method: "POST",
        cookies: auth.cookies,
        headers: auth.headers,
      });
      expect(archRes.status).toBe(200);
      expect(archRes.data.isActive).toBe(false);

      // Reactivate
      const reactRes = await apiRequest(`/api/v1/assets/${asset.id}/reactivate`, {
        method: "POST",
        cookies: auth.cookies,
        headers: auth.headers,
      });
      expect(reactRes.status).toBe(200);
      expect(reactRes.data.isActive).toBe(true);
    });
  });

  describe("Role-Based Access Control (RBAC)", () => {
    it("allows tenant write roles (owner, admin, responsabile_tecnico, dispatcher, commerciale, amministrazione)", async () => {
      // Platform superadmin is not a tenant-scoped role; its authority is verified separately by auth middleware tests.
      const writeRoles: UserRole[] = [
        "owner",
        "admin",
        "responsabile_tecnico",
        "dispatcher",
        "commerciale",
        "amministrazione",
      ];

      for (const role of writeRoles) {
        const auth = await createTestUserAndLogin(companyA, role);
        const customer = await db.createCustomer(companyA, { displayName: `Cust for ${role}` });
        const location = await db.createLocation(companyA, customer.id, { name: "Sede", address: "A", city: "B" });

        const createRes = await apiRequest("/api/v1/assets", {
          method: "POST",
          body: {
            customerId: customer.id,
            locationId: location.id,
            assetType: "allarme",
            name: `Asset created by ${role}`,
          },
          cookies: auth.cookies,
          headers: auth.headers,
        });

        expect(createRes.status).toBe(201);
      }
    });

    it("enforces read-only access for 'technician' (GET ok, POST/PUT/archive return 403)", async () => {
      const techAuth = await createTestUserAndLogin(companyA, "technician");
      const customer = await db.createCustomer(companyA, { displayName: "Cust Tech" });
      const location = await db.createLocation(companyA, customer.id, { name: "Sede", address: "A", city: "B" });
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Asset for Tech Test",
        assetType: "rete_cablaggio",
      });

      // GET list -> 200
      const listRes = await apiRequest("/api/v1/assets", { cookies: techAuth.cookies });
      expect(listRes.status).toBe(200);

      // GET single -> 200
      const getRes = await apiRequest(`/api/v1/assets/${asset.id}`, { cookies: techAuth.cookies });
      expect(getRes.status).toBe(200);

      // POST create -> 403
      const createRes = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: { customerId: customer.id, locationId: location.id, assetType: "altro", name: "Tech Write Attempt" },
        cookies: techAuth.cookies,
        headers: techAuth.headers,
      });
      expect(createRes.status).toBe(403);

      // PUT update -> 403
      const updateRes = await apiRequest(`/api/v1/assets/${asset.id}`, {
        method: "PUT",
        body: { name: "Hacked by tech" },
        cookies: techAuth.cookies,
        headers: techAuth.headers,
      });
      expect(updateRes.status).toBe(403);

      // Archive -> 403
      const archRes = await apiRequest(`/api/v1/assets/${asset.id}/archive`, {
        method: "POST",
        cookies: techAuth.cookies,
        headers: techAuth.headers,
      });
      expect(archRes.status).toBe(403);
    });

    it("completely rejects 'cliente' role from all Assets APIs (403)", async () => {
      const clientAuth = await createTestUserAndLogin(companyA, "cliente");
      const customer = await db.createCustomer(companyA, { displayName: "Cust Client Test" });
      const location = await db.createLocation(companyA, customer.id, { name: "Sede", address: "A", city: "B" });
      const asset = await db.createAsset(companyA, customer.id, location.id, {
        name: "Asset Client Forbidden",
        assetType: "quadro",
      });

      // GET list -> 403
      const listRes = await apiRequest("/api/v1/assets", { cookies: clientAuth.cookies });
      expect(listRes.status).toBe(403);

      // GET single -> 403
      const getRes = await apiRequest(`/api/v1/assets/${asset.id}`, { cookies: clientAuth.cookies });
      expect(getRes.status).toBe(403);

      // POST -> 403
      const postRes = await apiRequest("/api/v1/assets", {
        method: "POST",
        body: { customerId: customer.id, locationId: location.id, assetType: "quadro", name: "Client Create Attempt" },
        cookies: clientAuth.cookies,
        headers: clientAuth.headers,
      });
      expect(postRes.status).toBe(403);
    });
  });

  describe("Cross-Tenant Isolation", () => {
    it("prevents Tenant B from reading, updating, archiving or reactivating Tenant A's asset", async () => {
      const authA = await createTestUserAndLogin(companyA, "admin");
      const authB = await createTestUserAndLogin(companyB, "admin");

      const custA = await db.createCustomer(companyA, { displayName: "Customer Tenant A" });
      const locA = await db.createLocation(companyA, custA.id, { name: "Sede A", address: "Via A", city: "MI" });
      const assetA = await db.createAsset(companyA, custA.id, locA.id, {
        name: "Quadro Elettrico Tenant A",
        assetType: "quadro",
      });

      // Tenant B GET -> 404
      const getRes = await apiRequest(`/api/v1/assets/${assetA.id}`, { cookies: authB.cookies });
      expect(getRes.status).toBe(404);

      // Tenant B list -> does not include assetA
      const listRes = await apiRequest("/api/v1/assets?activeOnly=false", { cookies: authB.cookies });
      expect(listRes.status).toBe(200);
      const bIds = listRes.data.map((x: any) => x.id);
      expect(bIds).not.toContain(assetA.id);

      // Tenant B PUT -> 404
      const putRes = await apiRequest(`/api/v1/assets/${assetA.id}`, {
        method: "PUT",
        body: { name: "Hijacked by Tenant B" },
        cookies: authB.cookies,
        headers: authB.headers,
      });
      expect(putRes.status).toBe(404);

      // Tenant B Archive -> 404
      const archRes = await apiRequest(`/api/v1/assets/${assetA.id}/archive`, {
        method: "POST",
        cookies: authB.cookies,
        headers: authB.headers,
      });
      expect(archRes.status).toBe(404);

      // Tenant B Reactivate -> 404
      const reactRes = await apiRequest(`/api/v1/assets/${assetA.id}/reactivate`, {
        method: "POST",
        cookies: authB.cookies,
        headers: authB.headers,
      });
      expect(reactRes.status).toBe(404);

      // Rejected cross-tenant mutations must not change the persisted record.
      const persistedAsset = await db.getAssetByIdAndCompany(assetA.id, companyA);
      expect(persistedAsset).not.toBeNull();
      expect(persistedAsset?.companyId).toBe(companyA);
      expect(persistedAsset?.name).toBe("Quadro Elettrico Tenant A");
      expect(persistedAsset?.isActive).toBe(true);
    });
    it("rejects repeated scalar list filters instead of passing arrays into the service", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const response = await apiRequest("/api/v1/assets?search=quad&search=inverter", {
        cookies: auth.cookies,
      });
      expect(response.status).toBe(400);
    });

    it("rejects unknown asset type, status, and non-boolean activeOnly filters", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      for (const query of [
        "assetType=unknown",
        "status=unknown",
        "activeOnly=maybe",
        "activeOnly=",
      ]) {
        const response = await apiRequest(`/api/v1/assets?${query}`, { cookies: auth.cookies });
        expect(response.status, query).toBe(400);
      }
    });

    it("accepts supported asset list enum filters and explicit activeOnly booleans", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      for (const query of [
        "assetType=quadro",
        "status=operativo",
        "activeOnly=true",
        "activeOnly=false",
      ]) {
        const response = await apiRequest(`/api/v1/assets?${query}`, { cookies: auth.cookies });
        expect(response.status, query).toBe(200);
      }
    });

    it("rejects zero as an invalid asset list limit", async () => {
      const auth = await createTestUserAndLogin(companyA, "admin");
      const response = await apiRequest("/api/v1/assets?limit=0", { cookies: auth.cookies });
      expect(response.status).toBe(400);
    });

  
  it("rejects an asset update without a valid CSRF header and preserves persisted state", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const customer = await db.createCustomer(companyA, { displayName: "CSRF Asset Customer" });
    const location = await db.createLocation(companyA, customer.id, {
      name: "CSRF Asset Location",
      address: "Via Test 1",
      city: "Roma",
    });
    const asset = await db.createAsset(companyA, customer.id, location.id, {
      name: "Original asset name",
      assetType: "quadro",
    });
    const before = await db.getAssetByIdAndCompany(asset.id, companyA);

    const response = await apiRequest(`/api/v1/assets/${asset.id}`, {
      method: "PUT",
      body: { name: "CSRF Attack Must Not Persist" },
      cookies: auth.cookies,
      // Deliberately omit the X-CSRF-Token header.
    });

    expect(response.status).toBe(403);
    expect(await db.getAssetByIdAndCompany(asset.id, companyA)).toEqual(before);
  });

  it("rejects archive and reactivate without CSRF and preserves persisted state", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const customer = await db.createCustomer(companyA, { displayName: "CSRF Archive Customer" });
    const location = await db.createLocation(companyA, customer.id, {
      name: "CSRF Archive Location",
      address: "Via Test 1",
      city: "Roma",
    });
    const asset = await db.createAsset(companyA, customer.id, location.id, {
      name: "CSRF Protected Asset",
      assetType: "quadro",
      isActive: true,
    });
    const before = await db.getAssetByIdAndCompany(asset.id, companyA);

    const archiveResponse = await apiRequest(`/api/v1/assets/${asset.id}/archive`, {
      method: "POST",
      cookies: auth.cookies,
    });
    expect(archiveResponse.status).toBe(403);
    expect(await db.getAssetByIdAndCompany(asset.id, companyA)).toEqual(before);

    const reactivateResponse = await apiRequest(`/api/v1/assets/${asset.id}/reactivate`, {
      method: "POST",
      cookies: auth.cookies,
    });
    expect(reactivateResponse.status).toBe(403);
    expect(await db.getAssetByIdAndCompany(asset.id, companyA)).toEqual(before);
  });

  });

  it("rejects asset creation without CSRF and leaves the tenant asset list unchanged", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const customer = await db.createCustomer(companyA, { displayName: "CSRF Create Customer" });
    const location = await db.createLocation(companyA, customer.id, {
      name: "CSRF Create Location",
      address: "Via Test 1",
      city: "Roma",
    });
    const before = await apiRequest("/api/v1/assets", { cookies: auth.cookies });
    expect(before.status).toBe(200);

    const response = await apiRequest("/api/v1/assets", {
      method: "POST",
      cookies: auth.cookies,
      body: {
        customerId: customer.id,
        locationId: location.id,
        assetType: "quadro",
        name: "CSRF Create Must Not Persist",
      },
    });

    expect(response.status).toBe(403);
    const after = await apiRequest("/api/v1/assets", { cookies: auth.cookies });
    expect(after.status).toBe(200);
    expect(after.data).toEqual(before.data);
  });



  it("rejects asset creation using another tenant's customer/location without persisting an asset", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const customerB = await db.createCustomer(companyB, {
      displayName: "Tenant B Private Customer",
    });
    const locationB = await db.createLocation(companyB, customerB.id, {
      name: "Tenant B Private Location",
      address: "Via Tenant B 2",
      city: "Roma",
    });
    const before = await apiRequest("/api/v1/assets?activeOnly=false", {
      cookies: auth.cookies,
    });
    expect(before.status).toBe(200);

    const response = await apiRequest("/api/v1/assets", {
      method: "POST",
      cookies: auth.cookies,
      headers: auth.headers,
      body: {
        customerId: customerB.id,
        locationId: locationB.id,
        assetType: "quadro",
        name: "Cross-Tenant Asset Must Not Persist",
      },
    });

    expect([400, 404]).toContain(response.status);
    const after = await apiRequest("/api/v1/assets?activeOnly=false", {
      cookies: auth.cookies,
    });
    expect(after.status).toBe(200);
    expect(after.data).toEqual(before.data);
  });


  it("rejects asset archive when CSRF header mismatches the cookie and preserves persisted state", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const customer = await db.createCustomer(companyA, { displayName: "CSRF Mismatch Customer" });
    const location = await db.createLocation(companyA, customer.id, {
      name: "CSRF Mismatch Location", address: "Via Test 1", city: "Roma",
    });
    const asset = await db.createAsset(companyA, customer.id, location.id, {
      name: "CSRF Mismatch Asset", assetType: "quadro", isActive: true,
    });
    const before = await db.getAssetByIdAndCompany(asset.id, companyA);

    const response = await apiRequest(`/api/v1/assets/${asset.id}/archive`, {
      method: "POST",
      cookies: auth.cookies,
      headers: { ...auth.headers, "x-csrf-token": "mismatched-csrf-token" },
    });

    expect(response.status).toBe(403);
    expect(await db.getAssetByIdAndCompany(asset.id, companyA)).toEqual(before);
  });
  it("rejects repeated scalar filters on the asset list", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const response = await apiRequest("/api/v1/assets?activeOnly=true&activeOnly=false", {
      cookies: auth.cookies,
    });

    expect(response.status).toBe(400);
    expect(response.data.detail).toMatch(/valori singoli/i);
  });


  it("rejects an unsafe integer list limit before querying assets", async () => {
    const auth = await createTestUserAndLogin(companyA, "admin");
    const response = await apiRequest("/api/v1/assets?limit=9007199254740992", {
      cookies: auth.cookies,
    });

    expect(response.status).toBe(400);
    expect(response.data.detail).toMatch(/limit non valido/i);
  });

});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import { createApp } from "./app";
import { db } from "./db";
import { generateTokens } from "./security";
import { config } from "./config";

let server: http.Server;
let baseUrl: string;
let originalRuntimeMode: string | undefined;
let originalJwtSecret: string | undefined;
let originalNodeEnv: string;
let originalEmailVerification: boolean;
const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

beforeEach(async () => {
  originalRuntimeMode = process.env.BASEGRID_RUNTIME_MODE;
  originalJwtSecret = process.env.JWT_SECRET;
  originalNodeEnv = config.NODE_ENV;
  originalEmailVerification = config.EMAIL_VERIFICATION_ENABLED;
  process.env.BASEGRID_RUNTIME_MODE = "test";
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  config.EMAIL_VERIFICATION_ENABLED = false;
  db.seedInitialData();
  await new Promise<void>((resolve) => {
    server = http.createServer(createApp());
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (originalRuntimeMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
  else process.env.BASEGRID_RUNTIME_MODE = originalRuntimeMode;
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
  config.NODE_ENV = originalNodeEnv;
  config.EMAIL_VERIFICATION_ENABLED = originalEmailVerification;
});

async function requestApi(
  path: string,
  options: { method?: string; accessToken?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.accessToken) headers.cookie = `access_token=${options.accessToken}`;
  if (options.method && options.method !== "GET") {
    headers.cookie = [headers.cookie, "csrf_token=test-csrf-token"].filter(Boolean).join("; ");
    headers["x-csrf-token"] = "test-csrf-token";
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: await response.json() };
}

describe("Expired company trial write guard", () => {
  it("denies writes without mutating persisted company data while preserving trial status reads", async () => {
    const email = `expired-trial-${Date.now()}@example.test`;
    const registration = await requestApi("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "SecurePassword123!", full_name: "Trial Owner", company_name: "Trial Company" },
    });
    expect(registration.status).toBe(201);

    const user = await db.findUserByEmail(email);
    expect(user).toBeTruthy();
    const before = await db.findCompanyById(user!.companyId);
    expect(before).toBeTruthy();
    await db.updateCompany(user!.companyId, {
      trialStartedAt: "2026-01-01T00:00:00.000Z",
      trialEndsAt: "2026-01-15T00:00:00.000Z",
    });
    const beforeDeniedMutation = await db.findCompanyById(user!.companyId);
    expect(beforeDeniedMutation).toBeTruthy();

    const accessToken = generateTokens(user!).accessToken;
    const status = await requestApi("/api/v1/company/trial", { accessToken });
    expect(status.status).toBe(200);
    expect(status.body.status).toBe("expired");

    const mutation = await requestApi("/api/v1/company/settings", {
      method: "PUT",
      accessToken,
      body: { name: "Must not persist" },
    });
    expect(mutation.status).toBe(403);
    expect(mutation.body.code).toBe("COMPANY_TRIAL_EXPIRED");

    const after = await db.findCompanyById(user!.companyId);
    expect(after?.name).toBe(beforeDeniedMutation?.name);
    expect(after?.updatedAt).toBe(beforeDeniedMutation?.updatedAt);
  });

  it("allows required onboarding during an active trial, then denies operational writes without mutation", async () => {
    const email = `active-trial-readonly-${Date.now()}@example.test`;
    const registration = await requestApi("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "SecurePassword123!", full_name: "Trial Owner", company_name: "Trial Company" },
    });
    expect(registration.status).toBe(201);

    const user = await db.findUserByEmail(email);
    expect(user).toBeTruthy();
    const now = Date.now();
    await db.updateCompany(user!.companyId, {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    });

    const accessToken = generateTokens(user!).accessToken;
    const onboarding = await requestApi("/api/v1/company/settings", {
      method: "PUT",
      accessToken,
      body: {
        vat_number: "IT12345678901",
        address: "Via Roma 10",
        contact_email: email,
        contact_phone: "+39061234567",
        service_area: "Roma e provincia",
        service_categories: ["installazione"],
        locale: "it-IT",
        time_zone: "Europe/Rome",
      },
    });
    expect(onboarding.status).toBe(200);

    const trialStatus = await requestApi("/api/v1/company/trial", { accessToken });
    expect(trialStatus.status).toBe(200);
    expect(trialStatus.body.status).toBe("active_trial");

    const beforeDeniedWrite = await db.findCompanyById(user!.companyId);
    expect(beforeDeniedWrite).toBeTruthy();
    const mutation = await requestApi("/api/v1/company/settings", {
      method: "PUT",
      accessToken,
      body: { name: "Must not persist" },
    });
    expect(mutation.status).toBe(403);
    expect(mutation.body.code).toBe("COMPANY_TRIAL_READ_ONLY");

    const afterDeniedWrite = await db.findCompanyById(user!.companyId);
    expect(afterDeniedWrite?.name).toBe(beforeDeniedWrite?.name);
    expect(afterDeniedWrite?.updatedAt).toBe(beforeDeniedWrite?.updatedAt);
  });

  it("blocks customer creation during an active unpaid trial and preserves the tenant customer list", async () => {
    const email = `trial-customer-write-${Date.now()}@example.test`;
    const registration = await requestApi("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "SecurePassword123!", full_name: "Trial Owner", company_name: "Trial Customer Company" },
    });
    expect(registration.status).toBe(201);

    const user = await db.findUserByEmail(email);
    expect(user).toBeTruthy();
    if (!user) throw new Error("Missing registered trial owner");

    const now = Date.now();
    await db.updateCompany(user.companyId, {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    });
    const accessToken = generateTokens(user).accessToken;
    const onboarding = await requestApi("/api/v1/company/settings", {
      method: "PUT",
      accessToken,
      body: {
        vat_number: "IT12345678901",
        address: "Via Roma 10",
        contact_email: email,
        contact_phone: "+39061234567",
        service_area: "Roma e provincia",
        service_categories: ["installazione"],
        locale: "it-IT",
        time_zone: "Europe/Rome",
      },
    });
    expect(onboarding.status).toBe(200);

    const before = await requestApi("/api/v1/customers", { accessToken });
    expect(before.status).toBe(200);

    const mutation = await requestApi("/api/v1/customers", {
      method: "POST",
      accessToken,
      body: { displayName: "Must Not Be Created During Trial" },
    });
    expect(mutation.status).toBe(403);
    expect(mutation.body.code).toBe("COMPANY_TRIAL_READ_ONLY");

    const after = await requestApi("/api/v1/customers", { accessToken });
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before.body);
  });

  it("blocks report creation during an active unpaid trial and preserves persisted reports", async () => {
    const email = `trial-report-write-${Date.now()}@example.test`;
    const registration = await requestApi("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "SecurePassword123!", full_name: "Trial Report Owner", company_name: "Trial Report Company" },
    });
    expect(registration.status).toBe(201);
    const user = await db.findUserByEmail(email);
    expect(user).toBeTruthy();
    if (!user) throw new Error("Missing registered trial owner");

    const now = Date.now();
    await db.updateCompany(user.companyId, {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    });
    const accessToken = generateTokens(user).accessToken;
    const onboarding = await requestApi("/api/v1/company/settings", {
      method: "PUT", accessToken,
      body: {
        vat_number: "IT12345678901", address: "Via Roma 10", contact_email: email,
        contact_phone: "+39061234567", service_area: "Roma e provincia",
        service_categories: ["installazione"], locale: "it-IT", time_zone: "Europe/Rome",
      },
    });
    expect(onboarding.status).toBe(200);

    const customer = await db.createCustomer(user.companyId, { displayName: "Trial Report Customer" });
    const location = await db.createLocation(user.companyId, customer.id, {
      name: "Trial Report Location", address: "Via Roma 10", city: "Roma",
    });
    const before = await db.getReportsByCompany(user.companyId);
    const mutation = await requestApi("/api/v1/reports", {
      method: "POST", accessToken,
      body: {
        client_name: "Trial Report Customer", client_address: "Via Roma 10", client_city: "Roma",
        customer_id: customer.id, location_id: location.id, date: "2026-12-27", time: "10:00",
        work_hours: 1, travel_hours: 0, materials_used: [], notes: "Must not persist during unpaid trial",
      },
    });
    expect(mutation.status).toBe(403);
    expect(mutation.body.code).toBe("COMPANY_TRIAL_READ_ONLY");
    expect(await db.getReportsByCompany(user.companyId)).toEqual(before);
  });
  it("blocks intervention creation during an active unpaid trial and preserves persisted interventions", async () => {
    const email = `trial-intervention-write-${Date.now()}@example.test`;
    const registration = await requestApi("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "SecurePassword123!", full_name: "Trial Intervention Owner", company_name: "Trial Intervention Company" },
    });
    expect(registration.status).toBe(201);
    const user = await db.findUserByEmail(email);
    expect(user).toBeTruthy();
    if (!user) throw new Error("Missing registered trial owner");

    const now = Date.now();
    await db.updateCompany(user.companyId, {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    });
    const accessToken = generateTokens(user).accessToken;
    const onboarding = await requestApi("/api/v1/company/settings", {
      method: "PUT", accessToken,
      body: {
        vat_number: "IT12345678901", address: "Via Roma 10", contact_email: email,
        contact_phone: "+39061234567", service_area: "Roma e provincia",
        service_categories: ["installazione"], locale: "it-IT", time_zone: "Europe/Rome",
      },
    });
    expect(onboarding.status).toBe(200);

    const customer = await db.createCustomer(user.companyId, { displayName: "Trial Intervention Customer" });
    const location = await db.createLocation(user.companyId, customer.id, {
      name: "Trial Intervention Location", address: "Via Roma 10", city: "Roma",
    });
    const before = await db.getInterventionsByCompany(user.companyId);
    const mutation = await requestApi("/api/v1/interventions", {
      method: "POST", accessToken,
      body: { customerId: customer.id, locationId: location.id, description: "Must not persist during unpaid trial" },
    });
    expect(mutation.status).toBe(403);
    expect(mutation.body.code).toBe("COMPANY_TRIAL_READ_ONLY");
    expect(await db.getInterventionsByCompany(user.companyId)).toEqual(before);
  });
  it("blocks asset creation during an active unpaid trial and preserves the tenant asset list", async () => {
    const email = `trial-asset-write-${Date.now()}@example.test`;
    const registration = await requestApi("/api/v1/auth/register", {
      method: "POST",
      body: { email, password: "SecurePassword123!", full_name: "Trial Asset Owner", company_name: "Trial Asset Company" },
    });
    expect(registration.status).toBe(201);
    const user = await db.findUserByEmail(email);
    expect(user).toBeTruthy();
    if (!user) throw new Error("Missing registered trial owner");

    const now = Date.now();
    await db.updateCompany(user.companyId, {
      trialStartedAt: new Date(now - 1000).toISOString(),
      trialEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
      stripeSubscriptionStatus: "Non configurato",
    });
    const accessToken = generateTokens(user).accessToken;
    const onboarding = await requestApi("/api/v1/company/settings", {
      method: "PUT", accessToken,
      body: {
        vat_number: "IT12345678901", address: "Via Roma 10", contact_email: email,
        contact_phone: "+39061234567", service_area: "Roma e provincia",
        service_categories: ["installazione"], locale: "it-IT", time_zone: "Europe/Rome",
      },
    });
    expect(onboarding.status).toBe(200);

    const customer = await db.createCustomer(user.companyId, { displayName: "Trial Asset Customer" });
    const location = await db.createLocation(user.companyId, customer.id, {
      name: "Trial Asset Location", address: "Via Roma 10", city: "Roma",
    });
    const before = await requestApi("/api/v1/assets", { accessToken });
    expect(before.status).toBe(200);

    const mutation = await requestApi("/api/v1/assets", {
      method: "POST", accessToken,
      body: { customerId: customer.id, locationId: location.id, assetType: "quadro", name: "Must Not Persist During Trial" },
    });
    expect(mutation.status).toBe(403);
    expect(mutation.body.code).toBe("COMPANY_TRIAL_READ_ONLY");

    const after = await requestApi("/api/v1/assets", { accessToken });
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before.body);
  });
});

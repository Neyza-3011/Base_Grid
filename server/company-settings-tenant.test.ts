import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import { createApp } from "./app";
import { db } from "./db";
import { tokenStore } from "./token-store";
import { generateTokens, generateCsrfToken, hashPassword } from "./security";

let server: http.Server;
let baseUrl: string;

const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";
const companyA = "comp-settings-tenant-a";
const companyB = "comp-settings-tenant-b";

function companyRecord(id: string, name: string) {
  const now = new Date().toISOString();
  return {
    id,
    name,
    vatNumber: "",
    trialGrantKey: "",
    address: "Via Test 1, Roma",
    contactEmail: "office@example.test",
    contactPhone: "+39 06 1234567",
    serviceArea: "Roma",
    serviceCategories: ["installazione"],
    locale: "it-IT",
    timeZone: "Europe/Rome",
    defaultHourlyRate: 45,
    reportFooterNotes: "",
    logoDataUrl: null,
    featurePdfExport: true,
    stripeSubscriptionStatus: "trialing",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

beforeEach(async () => {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const { config } = await import("./config");
  config.EMAIL_VERIFICATION_ENABLED = false;
  db.seedInitialData?.();
  tokenStore.setAvailability(true);
  (db as any).companies.set(companyA, companyRecord(companyA, "Tenant A"));
  (db as any).companies.set(companyB, companyRecord(companyB, "Tenant B"));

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
});

async function createAuth(role: "admin" | "technician") {
  const { hash, salt } = hashPassword("TestPassword123!");
  const user = {
    id: `usr-settings-${role}`,
    email: `${role}.settings@example.test`,
    fullName: `Settings ${role}`,
    role,
    companyId: companyA,
    companyName: "Tenant A",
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
    cookies: `access_token=${accessToken}; csrf_token=${csrfToken}`,
    headers: {
      "content-type": "application/json",
      "x-csrf-token": csrfToken,
    },
  };
}

async function putCompanySettings(auth: Awaited<ReturnType<typeof createAuth>>, body: unknown) {
  return fetch(`${baseUrl}/api/v1/company/settings`, {
    method: "PUT",
    headers: { ...auth.headers, cookie: auth.cookies },
    body: JSON.stringify(body),
  });
}

describe("company settings tenant and role boundaries", () => {
  it("derives company ownership from the authenticated user and ignores client-supplied companyId", async () => {
    const auth = await createAuth("admin");
    const beforeB = await db.findCompanyById(companyB);

    const response = await putCompanySettings(auth, {
      name: "Tenant A Updated",
      companyId: companyB,
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.id).toBe(companyA);
    expect(body.name).toBe("Tenant A Updated");
    expect(await db.findCompanyById(companyA)).toMatchObject({ name: "Tenant A Updated" });
    expect(await db.findCompanyById(companyB)).toEqual(beforeB);
  });

  it("denies a technician company-settings mutation without changing persisted company data", async () => {
    const auth = await createAuth("technician");
    const beforeA = await db.findCompanyById(companyA);

    const response = await putCompanySettings(auth, { name: "Unauthorized Rename" });

    expect(response.status).toBe(403);
    expect(await db.findCompanyById(companyA)).toEqual(beforeA);
  });
  
  it("rejects an admin company-settings mutation without CSRF and preserves persisted data", async () => {
    const auth = await createAuth("admin");
    const before = await db.findCompanyById(companyA);

    const response = await fetch(`${baseUrl}/api/v1/company/settings`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        cookie: auth.cookies,
      },
      body: JSON.stringify({ name: "CSRF Attempt Must Not Persist" }),
    });

    expect(response.status).toBe(403);
    expect(await db.findCompanyById(companyA)).toEqual(before);
  });

  it("rejects subscription-status-only settings instead of implying payment activation", async () => {
    const auth = await createAuth("admin");
    const before = await db.findCompanyById(companyA);

    const response = await putCompanySettings(auth, { stripe_subscription_status: "active" });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      detail: "Nessun campo aziendale modificabile ricevuto.",
    });
    expect(await db.findCompanyById(companyA)).toEqual(before);
  });


  it("allows company-settings writes during an active unpaid trial", async () => {
    const auth = await createAuth("admin");
    const current = await db.findCompanyById(companyA);
    if (!current) throw new Error("Missing test tenant company A");

    const trialStartedAt = new Date(Date.now() - 60_000).toISOString();
    const trialEndsAt = new Date(Date.now() + 13 * 24 * 60 * 60 * 1000).toISOString();
    (db as any).companies.set(companyA, {
      ...current,
      trialStartedAt,
      trialEndsAt,
      stripeSubscriptionStatus: "trialing",
    });
    const before = await db.findCompanyById(companyA);

    const response = await putCompanySettings(auth, { name: "Trial Write Must Be Allowed" });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.name).toBe("Trial Write Must Be Allowed");
    expect(await db.findCompanyById(companyA)).toMatchObject({ name: "Trial Write Must Be Allowed" });
  });



  it("rejects company-settings writes when the CSRF header does not match the cookie and preserves data", async () => {
    const auth = await createAuth("admin");
    const before = await db.findCompanyById(companyA);

    const response = await fetch(`${baseUrl}/api/v1/company/settings`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        cookie: auth.cookies,
        "x-csrf-token": "deliberately-mismatched-csrf-token",
      },
      body: JSON.stringify({ name: "Mismatched CSRF Must Not Persist" }),
    });

    expect(response.status).toBe(403);
    expect(await db.findCompanyById(companyA)).toEqual(before);
  });


  it("does not allow tenant-admin settings updates to spoof billing or internal company fields", async () => {
    const auth = await createAuth("admin");
    const before = await db.findCompanyById(companyA);
    if (!before) throw new Error("Missing test tenant company A");

    const response = await putCompanySettings(auth, {
      name: "Legitimate Settings Update",
      stripe_subscription_status: "active",
      is_active: false,
      trial_grant_key: "attacker-controlled-grant-key",
    });

    expect(response.status).toBe(200);
    const after = await db.findCompanyById(companyA);
    expect(after?.name).toBe("Legitimate Settings Update");
    expect(after?.stripeSubscriptionStatus).toBe(before.stripeSubscriptionStatus);
    expect(after?.isActive).toBe(before.isActive);
    expect(after?.trialGrantKey).toBe(before.trialGrantKey);
  });
  it("rejects unknown-only settings payloads without mutating the company", async () => {
    const auth = await createAuth("admin");
    const before = await db.findCompanyById(companyA);

    const response = await putCompanySettings(auth, {
      unexpected_admin_override: "attacker-controlled",
      subscription_plan_id: "business_plus",
    });

    expect(response.status).toBe(400);
    expect(await db.findCompanyById(companyA)).toEqual(before);
  });

});

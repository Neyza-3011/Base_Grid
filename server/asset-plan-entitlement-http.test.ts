import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import { createApp } from "./app";
import { config } from "./config";
import { db } from "./db";
import { generateTokens, hashPassword } from "./security";

let server: http.Server;
let baseUrl: string;
let originalRuntimeMode: string | undefined;
let originalJwtSecret: string | undefined;
let originalEmailVerification: boolean;
let token = "";
const companyId = "company-plan-entitlement-http-test";
const userId = "user-plan-entitlement-http-test";
const jwtSecret = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

beforeEach(async () => {
  originalRuntimeMode = process.env.BASEGRID_RUNTIME_MODE;
  originalJwtSecret = process.env.JWT_SECRET;
  originalEmailVerification = config.EMAIL_VERIFICATION_ENABLED;
  process.env.BASEGRID_RUNTIME_MODE = "test";
  process.env.JWT_SECRET = jwtSecret;
  config.EMAIL_VERIFICATION_ENABLED = false;
  db.seedInitialData();

  const now = new Date().toISOString();
  (db as any).companies.set(companyId, {
    id: companyId, name: "Plan Entitlement Test Company", vatNumber: "12345678901",
    address: "Via Test 1, Roma", contactEmail: "office@example.test", contactPhone: "+39061234567",
    serviceArea: "Roma", serviceCategories: ["installazione"], locale: "it-IT", timeZone: "Europe/Rome",
    defaultHourlyRate: 50, reportFooterNotes: "", stripeSubscriptionStatus: "Non configurato",
    subscriptionPlanId: "starter", maxUsers: 3, featurePdfExport: true, isActive: true,
    trialStartedAt: null, trialEndsAt: null, trialGrantKey: null, createdAt: now, updatedAt: now,
  });

  const { hash, salt } = hashPassword("TestPassword123!");
  const user = {
    id: userId, email: "plan-entitlement-owner@example.test", fullName: "Plan Entitlement Owner",
    role: "owner" as const, companyId, companyName: "Plan Entitlement Test Company",
    passwordHash: hash, salt, isActive: true, provider: "local" as const, emailConfirmed: true,
    phoneNumber: "", createdAt: now, updatedAt: now, authVersion: 0,
  };
  (db as any).users.set(userId, user);
  token = generateTokens(user).accessToken;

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
  config.EMAIL_VERIFICATION_ENABLED = originalEmailVerification;
});

async function listAssets() {
  const response = await fetch(`${baseUrl}/api/v1/assets`, {
    headers: { cookie: `access_token=${token}`, accept: "application/json" },
  });
  return { status: response.status, body: await response.json() };
}

describe("asset-register plan entitlement HTTP contract", () => {
  it("denies Starter and allows Team independently of the payment-status label", async () => {
    const denied = await listAssets();
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("PLAN_FEATURE_NOT_INCLUDED");

    await db.updateCompany(companyId, { subscriptionPlanId: "team", maxUsers: 6 });
    const allowed = await listAssets();
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual([]);

    const company = await db.findCompanyById(companyId);
    expect(company?.stripeSubscriptionStatus).toBe("Non configurato");
  });
});

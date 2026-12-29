import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import { randomUUID } from "crypto";
import { createApp } from "./app";
import { config } from "./config";
import { db } from "./db";
import { generateTokens, hashPassword } from "./security";

let server: http.Server;
let baseUrl: string;
let originalRuntimeMode: string | undefined;
let originalJwtSecret: string | undefined;
let originalEmailVerification: boolean;
let companyId = "";
let token = "";
const jwtSecret = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

beforeEach(async () => {
  originalRuntimeMode = process.env.BASEGRID_RUNTIME_MODE;
  originalJwtSecret = process.env.JWT_SECRET;
  originalEmailVerification = config.EMAIL_VERIFICATION_ENABLED;
  process.env.BASEGRID_RUNTIME_MODE = "test";
  process.env.JWT_SECRET = jwtSecret;
  config.EMAIL_VERIFICATION_ENABLED = false;
  db.seedInitialData();

  const now = Date.now();
  companyId = `company-expired-trial-invite-${randomUUID()}`;
  const userId = `user-expired-trial-invite-${randomUUID()}`;
  const createdAt = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  (db as any).companies.set(companyId, {
    id: companyId,
    name: "Expired Trial Invite Company",
    vatNumber: "12345678901",
    address: "Via Test 1, Roma",
    contactEmail: "office@example.test",
    contactPhone: "+39061234567",
    serviceArea: "Roma",
    serviceCategories: ["installazione"],
    locale: "it-IT",
    timeZone: "Europe/Rome",
    defaultHourlyRate: 50,
    reportFooterNotes: "",
    stripeSubscriptionStatus: "Non configurato",
    subscriptionPlanId: "team",
    maxUsers: 6,
    featurePdfExport: true,
    isActive: true,
    trialStartedAt: createdAt,
    trialEndsAt: new Date(now - 16 * 24 * 60 * 60 * 1000).toISOString(),
    trialGrantKey: null,
    createdAt,
    updatedAt: createdAt,
  });

  const { hash, salt } = hashPassword("TestPassword123!");
  const user = {
    id: userId,
    email: `expired-trial-owner-${randomUUID()}@example.test`,
    fullName: "Expired Trial Owner",
    role: "owner" as const,
    companyId,
    companyName: "Expired Trial Invite Company",
    passwordHash: hash,
    salt,
    isActive: true,
    provider: "local" as const,
    emailConfirmed: true,
    phoneNumber: "",
    createdAt,
    updatedAt: createdAt,
    authVersion: 0,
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

describe("expired trial invitation write guard", () => {
  it("rejects a team invitation without creating a member after trial expiry", async () => {
    const invitedEmail = `new-member-${randomUUID()}@example.test`;
    const response = await fetch(`${baseUrl}/api/v1/users/team`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `access_token=${token}; csrf_token=test-csrf-token`,
        "x-csrf-token": "test-csrf-token",
      },
      body: JSON.stringify({ email: invitedEmail, fullName: "New Member", role: "technician" }),
    });
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.code).toBe("COMPANY_TRIAL_EXPIRED");
    expect(await db.findUserByEmail(invitedEmail)).toBeNull();
    expect((await db.getUsersByCompany(companyId)).filter((user) => user.isActive)).toHaveLength(1);
  });
});

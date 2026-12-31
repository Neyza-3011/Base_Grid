import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import { createApp } from "./app";
import { db } from "./db";
import { generateTokens } from "./security";

let server: http.Server;
let baseUrl: string;

const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

beforeEach(async () => {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const { config, PLATFORM_CEO_EMAIL } = await import("./config");
  config.EMAIL_VERIFICATION_ENABLED = false;
  config.SUPERADMIN_EMAIL = PLATFORM_CEO_EMAIL;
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
});

async function requestAs(email: string, path: string, method: string, payload?: unknown, accessTokenOverride?: string) {
  const actor = await db.findUserByEmail(email);
  if (!actor && !accessTokenOverride) throw new Error(`Missing test user: ${email}`);
  const accessToken = accessTokenOverride ?? generateTokens(actor!).accessToken;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
      cookie: `access_token=${accessToken}; csrf_token=test-csrf-token`,
      "x-csrf-token": "test-csrf-token",
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

async function createTechnician() {
  const { user: owner } = await db.createUser({
    email: "lifecycle-owner@example.test",
    fullName: "Lifecycle Owner",
    password: "A-strong-test-password-123!",
    companyName: "Lifecycle Test Company",
    role: "owner",
    emailConfirmed: true,
  });
  const technician = await db.createTeamMember({
    companyId: owner.companyId,
    companyName: owner.companyName,
    email: "lifecycle-technician@example.test",
    fullName: "Lifecycle Technician",
    role: "technician",
    phoneNumber: "+39000000000",
    passwordHash: "test-password-hash",
    salt: "test-salt",
    provider: "local",
    isActive: true,
    emailConfirmed: true,
  });
  return { owner, technician };
}

describe("platform-admin user lifecycle controls", () => {
  it("persists a ban, invalidates existing access tokens, and permits unban without reviving old sessions", async () => {
    const { owner, technician } = await createTechnician();
    const oldAccessToken = generateTokens(technician).accessToken;
    const base = `/api/v1/admin/tenants/${owner.companyId}/users/${technician.id}`;

    const banned = await requestAs("jack.cardinali15@gmail.com", `${base}/ban`, "POST", {
      reason: "Abuso della piattaforma",
    });
    expect(banned.status).toBe(200);
    expect(banned.body.user).toMatchObject({ id: technician.id, is_banned: true });
    expect((await db.findUserById(technician.id))?.isBanned).toBe(true);

    const blockedSession = await requestAs(
      "jack.cardinali15@gmail.com",
      "/api/v1/auth/session",
      "GET",
      undefined,
      oldAccessToken,
    );
    expect(blockedSession.status).toBe(401);

    const unbanned = await requestAs("jack.cardinali15@gmail.com", `${base}/unban`, "POST", {});
    expect(unbanned.status).toBe(200);
    expect(unbanned.body.user).toMatchObject({ id: technician.id, is_banned: false, ban_reason: null });
    expect((await db.findUserById(technician.id))?.isBanned).toBe(false);

    const oldSessionStillInvalid = await requestAs(
      "jack.cardinali15@gmail.com",
      "/api/v1/auth/session",
      "GET",
      undefined,
      oldAccessToken,
    );
    expect(oldSessionStillInvalid.status).toBe(401);

    const audit = await db.getAdminAuditEvents(20);
    expect(audit).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "user.banned", targetId: technician.id }),
      expect.objectContaining({ action: "user.unbanned", targetId: technician.id }),
    ]));
  });

  it("permanently deletes the account, preserves audit history, and frees the email for registration", async () => {
    const { owner, technician } = await createTechnician();
    const originalEmail = technician.email;
    const oldAccessToken = generateTokens(technician).accessToken;
    const path = `/api/v1/admin/tenants/${owner.companyId}/users/${technician.id}`;
    await db.createAdminAuditEvent({
      actorUserId: technician.id,
      action: "test.user.audit",
      targetType: "user",
      targetId: technician.id,
    });

    const erased = await requestAs("jack.cardinali15@gmail.com", path, "DELETE", {
      confirmation_email: originalEmail,
    });
    expect(erased.status).toBe(200);
    expect(erased.body).toMatchObject({
      deleted: true,
      account_email_reusable: true,
      operational_records_retained: true,
    });

    expect(await db.findUserByEmail(originalEmail)).toBeNull();
    expect(await db.findUserById(technician.id)).toBeNull();
    expect(await db.getUserByIdAndCompany(technician.id, owner.companyId)).toBeNull();
    expect((await db.getUsersByCompany(owner.companyId)).some((user) => user.id === technician.id)).toBe(false);

    const oldSession = await requestAs(
      "jack.cardinali15@gmail.com",
      "/api/v1/auth/session",
      "GET",
      undefined,
      oldAccessToken,
    );
    expect(oldSession.status).toBe(401);

    const recreated = await db.createUser({
      email: originalEmail,
      fullName: "New Identity",
      password: "Another-strong-test-password-123!",
      companyName: "Recreated Company",
      role: "owner",
      emailConfirmed: true,
    });
    expect(recreated.user.email).toBe(originalEmail);
    expect(recreated.user.id).not.toBe(technician.id);
    expect(await db.getAdminAuditEvents(20)).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "user.account.permanently_deleted", targetId: technician.id }),
      expect.objectContaining({ action: "test.user.audit", targetId: technician.id, actorUserId: null }),
    ]));
  });

  it("refuses to delete the last active owner/admin", async () => {
    const { user: owner } = await db.createUser({
      email: "last-owner@example.test",
      fullName: "Last Owner",
      password: "A-strong-test-password-123!",
      companyName: "Last Owner Company",
      role: "owner",
      emailConfirmed: true,
    });
    const response = await requestAs(
      "jack.cardinali15@gmail.com",
      `/api/v1/admin/tenants/${owner.companyId}/users/${owner.id}`,
      "DELETE",
      { confirmation_email: owner.email },
    );
    expect(response.status).toBe(409);
    expect(await db.findUserById(owner.id)).not.toBeNull();
  });

  it("rejects account erasure without exact email confirmation and protects the platform CEO", async () => {
    const { owner, technician } = await createTechnician();
    const path = `/api/v1/admin/tenants/${owner.companyId}/users/${technician.id}`;
    const missingConfirmation = await requestAs(
      "jack.cardinali15@gmail.com",
      path,
      "DELETE",
      { confirmation_email: "wrong@example.test" },
    );
    expect(missingConfirmation.status).toBe(400);
    expect(await db.findUserById(technician.id)).not.toBeNull();

    const protectedCeo = await requestAs(
      "jack.cardinali15@gmail.com",
      "/api/v1/admin/tenants/comp-master-001/users/usr-superadmin-001/ban",
      "POST",
      { reason: "Should never be accepted" },
    );
    expect(protectedCeo.status).toBe(403);
    expect((await db.findUserById("usr-superadmin-001"))?.isBanned).not.toBe(true);
  });

  it("rejects a ban without a valid reason and does not mutate the target", async () => {
    const { owner, technician } = await createTechnician();
    const response = await requestAs(
      "jack.cardinali15@gmail.com",
      `/api/v1/admin/tenants/${owner.companyId}/users/${technician.id}/ban`,
      "POST",
      { reason: "x" },
    );
    expect(response.status).toBe(400);
    expect((await db.findUserById(technician.id))?.isBanned).not.toBe(true);
    expect((await db.getAdminAuditEvents(20)).some((event) => event.targetId === technician.id)).toBe(false);
  });
});
